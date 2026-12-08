package handlers

// Users, sessions and access control.
//
// A user signs in with email and password and gets a short-lived access token
// (JWT) plus a refresh token in an HttpOnly cookie. Refresh tokens are kept in
// the sessions table, hashed, so sessions survive a restart and can be ended.
//
// What a user may do depends on their role in the organization named by the
// X-Organization-ID header: owner > admin > inspector > viewer.

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/validation"
	"github.com/golang-jwt/jwt/v5"
	"github.com/lib/pq"
	"golang.org/x/crypto/bcrypt"
)

const (
	RoleOwner     = "owner"
	RoleAdmin     = "admin"
	RoleInspector = "inspector"
	RoleViewer    = "viewer"
)

var roleRank = map[string]int{RoleViewer: 1, RoleInspector: 2, RoleAdmin: 3, RoleOwner: 4}

const (
	accessTokenDuration = 15 * time.Minute
	// A session ends after this long without use. Using it, which the web
	// app does at least every accessTokenDuration, starts the time anew.
	refreshTokenDuration = 30 * 24 * time.Hour
	// However much it is used, a session ends this long after the login.
	maxSessionDuration = 365 * 24 * time.Hour
	refreshCookie      = "refresh_token"

	// minJWTSecretLength is the shortest JWT_SECRET the server accepts.
	minJWTSecretLength = 32
)

// Settings from the environment. See LoadConfig.
var (
	jwtSecret         string
	adminEmail        string
	adminPassword     string
	allowRegistration bool
	// registrationLockedByEnv is true when ALLOW_REGISTRATION is set. It then
	// decides whether registration is open, whatever the settings say.
	registrationLockedByEnv bool
	secureCookies           bool
	// racklogVersion is the running version, for the admin overview.
	racklogVersion string
	// backupDir is where the backup container writes its dumps, read-only.
	backupDir  string
	trustProxy bool
)

func init() {
	LoadConfig()
}

// LoadConfig reads the settings from the environment. It runs at startup;
// tests call it again after setting their own values.
func LoadConfig() {
	jwtSecret = os.Getenv("JWT_SECRET")
	adminEmail = normalizeEmail(getEnv("ADMIN_EMAIL", "admin@localhost"))
	adminPassword = os.Getenv("ADMIN_PASS")
	allowRegistration = os.Getenv("ALLOW_REGISTRATION") == "true"
	registrationLockedByEnv = strings.TrimSpace(os.Getenv("ALLOW_REGISTRATION")) != ""
	racklogVersion = getEnv("RACKLOG_VERSION", "")
	if racklogVersion == "" {
		racklogVersion = "dev"
	}
	backupDir = os.Getenv("BACKUP_DIR_IN_APP")
	lastRegistrationOpen.Store(nil)
	secureCookies = os.Getenv("COOKIE_SECURE") == "true"
	trustProxy = os.Getenv("TRUST_PROXY") == "true"
}

// ValidateConfig reports whether the settings are usable. There is
// deliberately no default for the JWT secret.
func ValidateConfig() error {
	if len(jwtSecret) < minJWTSecretLength {
		return fmt.Errorf("JWT_SECRET must be at least %d characters long", minJWTSecretLength)
	}
	return nil
}

// EnsureFirstUser creates the first user from ADMIN_EMAIL and ADMIN_PASS when
// the database has none. That user becomes owner of every organization that
// already exists, which carries installations from before there were users
// over to the new model.
func EnsureFirstUser(db *sql.DB) error {
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM users`).Scan(&count); err != nil {
		return err
	}
	// The settings row, with the defaults from the environment.
	if _, err := loadSettings(context.Background(), db); err != nil {
		return err
	}
	if count > 0 {
		return nil
	}
	if adminPassword == "" {
		if allowRegistration {
			return nil // the first person to register starts the installation
		}
		return errors.New("there are no users yet: set ADMIN_PASS (and ADMIN_EMAIL) to create the first one, or ALLOW_REGISTRATION=true")
	}

	hash, err := hashPassword(adminPassword)
	if err != nil {
		return err
	}

	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	var userID int
	err = tx.QueryRow(
		`INSERT INTO users (email, name, password_hash, is_instance_admin, can_create_organizations) VALUES ($1, 'Admin', $2, TRUE, TRUE) RETURNING id`,
		adminEmail, hash,
	).Scan(&userID)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(
		`INSERT INTO memberships (user_id, organization_id, role) SELECT $1, id, $2 FROM organizations`,
		userID, RoleOwner,
	); err != nil {
		return err
	}
	return tx.Commit()
}

// --- small helpers ---------------------------------------------------------

func normalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

func hashPassword(password string) (string, error) {
	// bcrypt ignores everything after 72 bytes, so longer passwords are refused.
	if len(password) > 72 {
		return "", errors.New("password is longer than 72 bytes")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	return string(hash), err
}

// randomToken returns a token for the client and the hash to store.
func randomToken() (token, hash string, err error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", "", err
	}
	token = hex.EncodeToString(b)
	return token, hashToken(token), nil
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

// serverError answers a request that failed for a reason the client cannot
// fix. The error goes to the log and not to the client, because it may name
// tables, columns or values of the database.
func serverError(w http.ResponseWriter, r *http.Request, err error) {
	var pqErr *pq.Error
	if errors.As(err, &pqErr) {
		switch pqErr.Code {
		case "23505": // unique_violation
			http.Error(w, "this exists already", http.StatusConflict)
			return
		case "23503": // foreign_key_violation
			http.Error(w, "this is still in use", http.StatusConflict)
			return
		}
	}
	log.Printf("%s %s: %v", r.Method, r.URL.Path, err)
	http.Error(w, "internal server error", http.StatusInternalServerError)
}

func getEnv(key, fallback string) string {
	if value, ok := os.LookupEnv(key); ok {
		return value
	}
	return fallback
}

// currentUserID returns the signed-in user. Only valid behind AuthMiddleware.
func currentUserID(r *http.Request) int {
	id, _ := r.Context().Value("user_id").(int)
	return id
}

// currentRole returns the user's role in the organization of the request.
// Only valid behind RequireOrganization.
func currentRole(r *http.Request) string {
	role, _ := r.Context().Value("role").(string)
	return role
}

func currentOrganizationID(r *http.Request) int {
	id, _ := r.Context().Value("organization_id").(int)
	return id
}

// ResetPassword gives a user a new random password and ends all their
// sessions. It is for the command line: RackLog sends no email, so this is
// how someone who forgot their password gets back in. The user should change
// the password after signing in.
func ResetPassword(db *sql.DB, email string) (password string, err error) {
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	password = hex.EncodeToString(b)
	hash, err := hashPassword(password)
	if err != nil {
		return "", err
	}

	tx, err := db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()

	var userID int
	err = tx.QueryRow(`UPDATE users SET password_hash = $1 WHERE email = $2 RETURNING id`, hash, normalizeEmail(email)).Scan(&userID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("there is no user with the email address %s", normalizeEmail(email))
	}
	if err != nil {
		return "", err
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE user_id = $1`, userID); err != nil {
		return "", err
	}
	failedLogins.reset(normalizeEmail(email))
	return password, tx.Commit()
}

// --- sessions and tokens ---------------------------------------------------

type LoginResponse struct {
	AccessToken string `json:"access_token"`
	ExpiresIn   int64  `json:"expires_in"`
}

type Claims struct {
	UserID int `json:"uid"`
	jwt.RegisteredClaims
}

func generateAccessToken(userID int) (string, error) {
	claims := Claims{
		UserID: userID,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(accessTokenDuration)),
			IssuedAt:  jwt.NewNumericDate(time.Now()),
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(jwtSecret))
}

func setRefreshCookie(w http.ResponseWriter, value string, expires time.Time) {
	cookie := &http.Cookie{
		Name:     refreshCookie,
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		Secure:   secureCookies,
		SameSite: http.SameSiteStrictMode,
		Expires:  expires,
	}
	if value == "" {
		cookie.MaxAge = -1
	}
	http.SetCookie(w, cookie)
}

// startSession signs the user in: it stores a session, sets the refresh
// cookie and writes the access token as the response.
func startSession(w http.ResponseWriter, db *sql.DB, userID int, status int) {
	token, hash, err := randomToken()
	if err != nil {
		http.Error(w, "failed to create session", http.StatusInternalServerError)
		return
	}
	expires := time.Now().Add(refreshTokenDuration)
	if _, err := db.Exec(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`, hash, userID, expires); err != nil {
		http.Error(w, "failed to create session", http.StatusInternalServerError)
		return
	}
	// Old sessions are only ever removed here, which is often enough.
	db.Exec(`DELETE FROM sessions WHERE expires_at < NOW()`)

	accessToken, err := generateAccessToken(userID)
	if err != nil {
		http.Error(w, "failed to create session", http.StatusInternalServerError)
		return
	}
	setRefreshCookie(w, token, expires)
	writeJSON(w, status, LoginResponse{AccessToken: accessToken, ExpiresIn: int64(accessTokenDuration.Seconds())})
}

// A valid hash to compare against when the email is unknown, so that a login
// attempt takes equally long whether or not the account exists.
var dummyPasswordHash, _ = bcrypt.GenerateFromPassword([]byte("no such user"), bcrypt.DefaultCost)

// Wrong passwords per email address, whichever address they come from. This
// is what stops someone who guesses from many addresses at once. It counts
// unknown email addresses too, so that it does not tell which ones exist.
var failedLogins = newRateLimiter(10, 15*time.Minute)

// Login signs a user in with email and password.
func Login(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.LoginRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		db := getDB()
		email := normalizeEmail(req.Email)

		if blocked, wait := failedLogins.blocked(email); blocked {
			tooManyRequests(w, wait)
			return
		}

		var userID int
		var hash string
		var disabled bool
		err := db.QueryRowContext(r.Context(), `SELECT id, password_hash, disabled_at IS NOT NULL FROM users WHERE email = $1`, email).Scan(&userID, &hash, &disabled)
		if errors.Is(err, sql.ErrNoRows) {
			bcrypt.CompareHashAndPassword(dummyPasswordHash, []byte(req.Password))
			failedLogins.allow(email)
			http.Error(w, "invalid credentials", http.StatusUnauthorized)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}
		if bcrypt.CompareHashAndPassword([]byte(hash), []byte(req.Password)) != nil {
			failedLogins.allow(email)
			http.Error(w, "invalid credentials", http.StatusUnauthorized)
			return
		}
		failedLogins.reset(email)
		// Only told after the right password, so it does not reveal accounts.
		if disabled {
			http.Error(w, "account disabled", http.StatusForbidden)
			return
		}
		if _, err := db.ExecContext(r.Context(), `UPDATE users SET last_login_at = NOW() WHERE id = $1`, userID); err != nil {
			serverError(w, r, err)
			return
		}

		startSession(w, db, userID, http.StatusOK)
	}
}

// Refresh issues a new access token for the session in the refresh cookie and
// extends the session, so that someone who keeps using the app stays signed in.
func Refresh(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		cookie, err := r.Cookie(refreshCookie)
		if err != nil || cookie.Value == "" {
			http.Error(w, "not signed in", http.StatusUnauthorized)
			return
		}

		var userID int
		var expires time.Time
		err = getDB().QueryRowContext(r.Context(),
			`UPDATE sessions SET expires_at = LEAST($2::timestamptz, created_at + make_interval(secs => $3))
			 WHERE token_hash = $1 AND expires_at > NOW()
			   AND user_id IN (SELECT id FROM users WHERE disabled_at IS NULL)
			 RETURNING user_id, expires_at`,
			hashToken(cookie.Value), time.Now().Add(refreshTokenDuration), maxSessionDuration.Seconds(),
		).Scan(&userID, &expires)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "invalid or expired session", http.StatusUnauthorized)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}

		accessToken, err := generateAccessToken(userID)
		if err != nil {
			http.Error(w, "failed to generate token", http.StatusInternalServerError)
			return
		}
		setRefreshCookie(w, cookie.Value, expires)
		writeJSON(w, http.StatusOK, LoginResponse{AccessToken: accessToken, ExpiresIn: int64(accessTokenDuration.Seconds())})
	}
}

// Logout ends the session in the refresh cookie.
func Logout(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if cookie, err := r.Cookie(refreshCookie); err == nil {
			getDB().ExecContext(r.Context(), `DELETE FROM sessions WHERE token_hash = $1`, hashToken(cookie.Value))
			setRefreshCookie(w, "", time.Unix(0, 0))
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// GetConfig tells the web app which sign-up options this installation offers.
func GetConfig() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]bool{"registration_enabled": registrationOpenNow()})
	}
}

// Register creates a user and signs them in. With an invitation token the
// user joins that organization. With a platform invitation token, or while
// registration is open, the user registers on their own, with an
// organization of their own when they name one and may create it.
func Register(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.RegisterRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		invited := req.InvitationToken != ""
		platformInvited := !invited && req.PlatformInvitationToken != ""

		hash, err := hashPassword(req.Password)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		db := getDB()
		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		settings, err := loadSettings(r.Context(), tx)
		if err != nil {
			serverError(w, r, err)
			return
		}
		if !invited && !platformInvited && !settings.RegistrationOpen {
			http.Error(w, "registration is disabled, ask for an invitation", http.StatusForbidden)
			return
		}

		var platform platformInvitationRow
		if platformInvited {
			platform, err = lockPlatformInvitation(r.Context(), tx, req.PlatformInvitationToken)
			if err != nil {
				writePlatformInvitationError(w, r, err)
				return
			}
		}

		// The first user of an installation may administer it.
		canCreate := settings.DefaultCanCreateOrganizations || (platformInvited && platform.canCreateOrganizations)
		var userID int
		err = tx.QueryRowContext(r.Context(),
			`INSERT INTO users (email, name, password_hash, is_instance_admin, can_create_organizations, max_organizations)
			 VALUES ($1, $2, $3, NOT EXISTS (SELECT 1 FROM users), $4 OR NOT EXISTS (SELECT 1 FROM users), $5) RETURNING id`,
			normalizeEmail(req.Email), strings.TrimSpace(req.Name), hash, canCreate, settings.DefaultMaxOrganizations,
		).Scan(&userID)
		if err != nil {
			if isUniqueConstraint(err) {
				http.Error(w, "an account with this email already exists", http.StatusConflict)
				return
			}
			serverError(w, r, err)
			return
		}

		switch {
		case invited:
			if _, err := acceptInvitation(r.Context(), tx, req.InvitationToken, userID); err != nil {
				writeInvitationError(w, r, err)
				return
			}
		case req.OrganizationName != "":
			allowed, err := canCreateOrganization(r.Context(), tx, userID, settings)
			if err != nil {
				serverError(w, r, err)
				return
			}
			if !allowed {
				http.Error(w, "you may not create organizations on this installation", http.StatusForbidden)
				return
			}
			if _, err := createOrganization(r.Context(), tx, req.OrganizationName, "", userID); err != nil {
				serverError(w, r, err)
				return
			}
		}
		if platformInvited {
			if err := redeemPlatformInvitation(r.Context(), tx, platform, userID); err != nil {
				serverError(w, r, err)
				return
			}
		}

		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}
		startSession(w, db, userID, http.StatusCreated)
	}
}

// Me returns the signed-in user and the organizations they belong to.
func Me(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		var user models.User
		var disabled bool
		err := db.QueryRowContext(r.Context(),
			`SELECT id, email, name, is_instance_admin, is_user_manager, disabled_at IS NOT NULL FROM users WHERE id = $1`, currentUserID(r),
		).Scan(&user.ID, &user.Email, &user.Name, &user.IsInstanceAdmin, &user.IsUserManager, &disabled)
		if err != nil {
			// The account was deleted while its access token was still valid.
			http.Error(w, "user not found", http.StatusUnauthorized)
			return
		}
		if disabled {
			http.Error(w, "account disabled", http.StatusForbidden)
			return
		}

		organizations, err := userOrganizations(r.Context(), db, user.ID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		settings, err := loadSettings(r.Context(), db)
		if err != nil {
			serverError(w, r, err)
			return
		}
		canCreate, err := canCreateOrganization(r.Context(), db, user.ID, settings)
		if err != nil {
			serverError(w, r, err)
			return
		}

		writeJSON(w, http.StatusOK, map[string]any{
			"user":          user,
			"organizations": organizations,
			// Whether this user may create further organizations.
			"can_create_organization": canCreate,
			// "", "users" or "full": what the user may do in the admin area.
			"admin_level": adminLevel(user.IsInstanceAdmin, user.IsUserManager),
			// A banner for everyone, empty for none.
			"instance_notice": settings.Notice,
			// Whether the installation has a legal notice (GET /imprint).
			"has_imprint": settings.Imprint != "",
		})
	}
}

// userOrganizations returns the organizations a user belongs to, by name.
func userOrganizations(ctx context.Context, db *sql.DB, userID int) ([]models.UserOrganization, error) {
	rows, err := db.QueryContext(ctx,
		`SELECT o.id, o.name, o.color, m.role FROM memberships m
		 JOIN organizations o ON o.id = m.organization_id
		 WHERE m.user_id = $1 ORDER BY o.name, o.id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	organizations := []models.UserOrganization{}
	for rows.Next() {
		var o models.UserOrganization
		if err := rows.Scan(&o.ID, &o.Name, &o.Color, &o.Role); err != nil {
			return nil, err
		}
		organizations = append(organizations, o)
	}
	return organizations, rows.Err()
}

// Overview returns every organization of the signed-in user with its key
// numbers.
func Overview(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizations, err := userOrganizations(r.Context(), db, currentUserID(r))
		if err != nil {
			serverError(w, r, err)
			return
		}
		ids := make([]int, len(organizations))
		for i, o := range organizations {
			ids[i] = o.ID
		}
		stats, err := organizationStats(r.Context(), db, ids)
		if err != nil {
			serverError(w, r, err)
			return
		}

		overview := make([]models.OrganizationOverview, len(organizations))
		for i, o := range organizations {
			overview[i] = models.OrganizationOverview{UserOrganization: o, Stats: *stats[o.ID]}
		}
		writeJSON(w, http.StatusOK, map[string]any{"organizations": overview})
	}
}

// UpdateProfile changes the signed-in user's name.
func UpdateProfile(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.UpdateProfileRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		var user models.User
		err := getDB().QueryRowContext(r.Context(),
			`UPDATE users SET name = $1 WHERE id = $2 RETURNING id, email, name, is_instance_admin, is_user_manager`,
			strings.TrimSpace(req.Name), currentUserID(r),
		).Scan(&user.ID, &user.Email, &user.Name, &user.IsInstanceAdmin, &user.IsUserManager)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "user not found", http.StatusUnauthorized)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, user)
	}
}

// ChangePassword sets a new password after checking the current one, and
// ends all other sessions of the user. The session of this request, named by
// the refresh cookie, stays signed in.
func ChangePassword(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.ChangePasswordRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		newHash, err := hashPassword(req.NewPassword)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		tx, err := getDB().BeginTx(r.Context(), nil)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		userID := currentUserID(r)
		var hash string
		err = tx.QueryRowContext(r.Context(), `SELECT password_hash FROM users WHERE id = $1 FOR UPDATE`, userID).Scan(&hash)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "user not found", http.StatusUnauthorized)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}
		if bcrypt.CompareHashAndPassword([]byte(hash), []byte(req.CurrentPassword)) != nil {
			http.Error(w, "the current password is wrong", http.StatusForbidden)
			return
		}

		if _, err := tx.ExecContext(r.Context(), `UPDATE users SET password_hash = $1 WHERE id = $2`, newHash, userID); err != nil {
			serverError(w, r, err)
			return
		}
		// Without a cookie there is no session to keep, so all of them end.
		keep := ""
		if cookie, err := r.Cookie(refreshCookie); err == nil && cookie.Value != "" {
			keep = hashToken(cookie.Value)
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2`, userID, keep); err != nil {
			serverError(w, r, err)
			return
		}
		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// --- middleware ------------------------------------------------------------

// AuthMiddleware requires a valid access token and puts the user's ID into
// the request context as "user_id".
func AuthMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tokenString, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok || tokenString == "" {
			http.Error(w, "authorization required", http.StatusUnauthorized)
			return
		}

		claims := &Claims{}
		token, err := jwt.ParseWithClaims(tokenString, claims, func(token *jwt.Token) (interface{}, error) {
			return []byte(jwtSecret), nil
		}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}))
		if err != nil || !token.Valid || claims.UserID == 0 {
			http.Error(w, "invalid token", http.StatusUnauthorized)
			return
		}

		ctx := context.WithValue(r.Context(), "user_id", claims.UserID)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// RequireOrganization reads the X-Organization-ID header, checks that the
// signed-in user is a member, and puts "organization_id" and "role" into the
// request context. It is what keeps organizations apart. Disabled users are
// refused, also while their access token is still valid.
func RequireOrganization(getDB func() *sql.DB) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			header := r.Header.Get("X-Organization-ID")
			if header == "" {
				http.Error(w, "X-Organization-ID header is required", http.StatusBadRequest)
				return
			}
			organizationID, err := strconv.Atoi(header)
			if err != nil {
				http.Error(w, "invalid X-Organization-ID header", http.StatusBadRequest)
				return
			}

			var role string
			err = getDB().QueryRowContext(r.Context(),
				`SELECT m.role FROM memberships m JOIN users u ON u.id = m.user_id
				 WHERE m.user_id = $1 AND m.organization_id = $2 AND u.disabled_at IS NULL`,
				currentUserID(r), organizationID,
			).Scan(&role)
			if errors.Is(err, sql.ErrNoRows) {
				http.Error(w, "you are not a member of this organization", http.StatusForbidden)
				return
			}
			if err != nil {
				serverError(w, r, err)
				return
			}

			ctx := context.WithValue(r.Context(), "organization_id", organizationID)
			ctx = context.WithValue(ctx, "role", role)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// RequireRole lets a request pass only if the user's role in the organization
// is at least `minimum`. Use it behind RequireOrganization.
func RequireRole(minimum string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if roleRank[currentRole(r)] < roleRank[minimum] {
				http.Error(w, "your role does not allow this", http.StatusForbidden)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
