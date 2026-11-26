package handlers

// Platform invitations (register without joining an organization) and
// password links. Both are one-time links an admin passes on; only a hash of
// their token is stored.

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/validation"
)

const (
	defaultPlatformInvitationDays = 7
	passwordLinkDuration          = 24 * time.Hour
)

var (
	errLinkUnknown = errors.New("this link is not known")
	errLinkUsed    = errors.New("this link is not valid any more")
)

// platformInvitationStatusSQL computes models.PlatformInvitation.Status.
const platformInvitationStatusSQL = `CASE WHEN i.revoked_at IS NOT NULL THEN 'revoked'
	WHEN i.redeemed_at IS NOT NULL THEN 'redeemed'
	WHEN i.expires_at <= NOW() THEN 'expired'
	ELSE 'open' END`

type platformInvitationRow struct {
	id                     int
	canCreateOrganizations bool
	email                  string
	note                   string
	expiresAt              time.Time
	status                 string
}

func findPlatformInvitation(ctx context.Context, q queryer, token string, lock bool) (platformInvitationRow, error) {
	var p platformInvitationRow
	query := `SELECT i.id, i.can_create_organizations, i.email, i.note, i.expires_at, ` + platformInvitationStatusSQL + `
		FROM instance_invitations i WHERE i.token_hash = $1`
	if lock {
		query += ` FOR UPDATE`
	}
	err := q.QueryRowContext(ctx, query, hashToken(token)).Scan(&p.id, &p.canCreateOrganizations, &p.email, &p.note, &p.expiresAt, &p.status)
	if errors.Is(err, sql.ErrNoRows) {
		return p, errLinkUnknown
	}
	if err != nil {
		return p, err
	}
	if p.status != "open" {
		return p, errLinkUsed
	}
	return p, nil
}

// lockPlatformInvitation finds an open platform invitation and locks it.
func lockPlatformInvitation(ctx context.Context, tx *sql.Tx, token string) (platformInvitationRow, error) {
	return findPlatformInvitation(ctx, tx, token, true)
}

// redeemPlatformInvitation marks a locked invitation as used by the user.
func redeemPlatformInvitation(ctx context.Context, tx *sql.Tx, p platformInvitationRow, userID int) error {
	if _, err := tx.ExecContext(ctx, `UPDATE instance_invitations SET redeemed_by = $1, redeemed_at = NOW() WHERE id = $2`, userID, p.id); err != nil {
		return err
	}
	return logAdminEvent(ctx, tx, userID, models.AdminActionInvitationRedeem, &userID, nil, p.note,
		map[string]any{"invitation_id": p.id, "can_create_organizations": p.canCreateOrganizations})
}

// writeLinkError answers 404 for unknown links and 410 for used, revoked or
// expired ones.
func writeLinkError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, errLinkUnknown):
		http.Error(w, err.Error(), http.StatusNotFound)
	case errors.Is(err, errLinkUsed):
		http.Error(w, err.Error(), http.StatusGone)
	default:
		serverError(w, r, err)
	}
}

func writePlatformInvitationError(w http.ResponseWriter, r *http.Request, err error) {
	writeLinkError(w, r, err)
}

// AdminListInvitations lists all platform invitations, newest first.
func AdminListInvitations(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rows, err := getDB().QueryContext(r.Context(),
			`SELECT i.id, i.can_create_organizations, i.email, i.note, COALESCE(c.name, ''), i.created_at, i.expires_at,
			        COALESCE(u.name, ''), i.redeemed_at, i.revoked_at, `+platformInvitationStatusSQL+`
			 FROM instance_invitations i
			 LEFT JOIN users c ON c.id = i.created_by
			 LEFT JOIN users u ON u.id = i.redeemed_by
			 ORDER BY i.created_at DESC, i.id DESC`)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer rows.Close()
		invitations := []models.PlatformInvitation{}
		for rows.Next() {
			var p models.PlatformInvitation
			if err := rows.Scan(&p.ID, &p.CanCreateOrganizations, &p.Email, &p.Note, &p.CreatedByName, &p.CreatedAt, &p.ExpiresAt,
				&p.RedeemedByName, &p.RedeemedAt, &p.RevokedAt, &p.Status); err != nil {
				serverError(w, r, err)
				return
			}
			invitations = append(invitations, p)
		}
		if err := rows.Err(); err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, invitations)
	}
}

// AdminCreateInvitation creates a platform invitation. The token is in this
// response only.
func AdminCreateInvitation(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.CreatePlatformInvitationRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		days := req.ExpiresInDays
		if days == 0 {
			days = defaultPlatformInvitationDays
		}
		token, hash, err := randomToken()
		if err != nil {
			serverError(w, r, err)
			return
		}
		tx, err := getDB().BeginTx(r.Context(), nil)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		p := models.PlatformInvitation{
			CanCreateOrganizations: req.CanCreateOrganizations,
			Email:                  normalizeEmail(req.Email),
			Note:                   strings.TrimSpace(req.Note),
			ExpiresAt:              time.Now().Add(time.Duration(days) * 24 * time.Hour),
			Status:                 "open",
			Token:                  token,
		}
		err = tx.QueryRowContext(r.Context(),
			`INSERT INTO instance_invitations (token_hash, can_create_organizations, email, note, created_by, expires_at)
			 VALUES ($1, $2, $3, $4, $5, $6)
			 RETURNING id, created_at, COALESCE((SELECT name FROM users WHERE id = $5), '')`,
			hash, p.CanCreateOrganizations, p.Email, p.Note, currentUserID(r), p.ExpiresAt,
		).Scan(&p.ID, &p.CreatedAt, &p.CreatedByName)
		if err != nil {
			serverError(w, r, err)
			return
		}
		if err := logAdminEvent(r.Context(), tx, currentUserID(r), models.AdminActionInvitationCreate, nil, nil, p.Note,
			map[string]any{"invitation_id": p.ID, "can_create_organizations": p.CanCreateOrganizations, "email": p.Email, "expires_at": p.ExpiresAt}); err != nil {
			serverError(w, r, err)
			return
		}
		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusCreated, p)
	}
}

// AdminRevokeInvitation revokes an open platform invitation.
func AdminRevokeInvitation(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, ok := intParam(r, "id")
		if !ok {
			http.Error(w, "invalid invitation id", http.StatusBadRequest)
			return
		}
		tx, err := getDB().BeginTx(r.Context(), nil)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		var status, note string
		err = tx.QueryRowContext(r.Context(),
			`SELECT `+platformInvitationStatusSQL+`, i.note FROM instance_invitations i WHERE i.id = $1 FOR UPDATE`, id,
		).Scan(&status, &note)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "invitation not found", http.StatusNotFound)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}
		if status != "open" {
			http.Error(w, "only an open invitation can be revoked", http.StatusConflict)
			return
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE instance_invitations SET revoked_at = NOW() WHERE id = $1`, id); err != nil {
			serverError(w, r, err)
			return
		}
		if err := logAdminEvent(r.Context(), tx, currentUserID(r), models.AdminActionInvitationRevoke, nil, nil, note,
			map[string]any{"invitation_id": id}); err != nil {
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

// LookupPlatformInvitation tells someone holding a platform invitation what
// it is for, before they register.
func LookupPlatformInvitation(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p, err := findPlatformInvitation(r.Context(), getDB(), r.URL.Query().Get("token"), false)
		if err != nil {
			writeLinkError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, models.PlatformInvitationInfo{Email: p.email, CanCreateOrganizations: p.canCreateOrganizations, ExpiresAt: p.expiresAt})
	}
}

// AcceptPlatformInvitation gives a signed-in user the right to create
// organizations when the invitation carries it, and uses it up. An
// invitation without the right does nothing for an existing account and
// stays valid.
func AcceptPlatformInvitation(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.PlatformInvitationTokenRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		tx, err := getDB().BeginTx(r.Context(), nil)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		p, err := lockPlatformInvitation(r.Context(), tx, req.Token)
		if err != nil {
			writeLinkError(w, r, err)
			return
		}
		userID := currentUserID(r)
		if p.canCreateOrganizations {
			if _, err := tx.ExecContext(r.Context(), `UPDATE users SET can_create_organizations = TRUE WHERE id = $1`, userID); err != nil {
				serverError(w, r, err)
				return
			}
			if err := redeemPlatformInvitation(r.Context(), tx, p, userID); err != nil {
				serverError(w, r, err)
				return
			}
		}
		var canCreate bool
		if err := tx.QueryRowContext(r.Context(), `SELECT can_create_organizations FROM users WHERE id = $1`, userID).Scan(&canCreate); err != nil {
			serverError(w, r, err)
			return
		}
		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"can_create_organizations": canCreate})
	}
}

// --- password links --------------------------------------------------------

// AdminPasswordLink creates a one-time link for a user to set a new password.
func AdminPasswordLink(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token, hash, err := randomToken()
		if err != nil {
			serverError(w, r, err)
			return
		}
		link := models.PasswordLink{Token: token, ExpiresAt: time.Now().Add(passwordLinkDuration)}
		adminAction(getDB, func(w http.ResponseWriter, r *http.Request, tx *sql.Tx, t adminTarget) bool {
			if _, err := tx.ExecContext(r.Context(),
				`INSERT INTO password_resets (token_hash, user_id, created_by, expires_at) VALUES ($1, $2, $3, $4)`,
				hash, t.id, currentUserID(r), link.ExpiresAt); err != nil {
				serverError(w, r, err)
				return false
			}
			if err := logAdminEvent(r.Context(), tx, currentUserID(r), models.AdminActionUserPasswordLink, &t.id, nil, t.name,
				map[string]any{"expires_at": link.ExpiresAt}); err != nil {
				serverError(w, r, err)
				return false
			}
			if err := tx.Commit(); err != nil {
				serverError(w, r, err)
				return false
			}
			writeJSON(w, http.StatusCreated, link)
			return false // answered already
		})(w, r)
	}
}

// findPasswordReset finds a password link by its token.
func findPasswordReset(ctx context.Context, q queryer, token string, lock bool) (id, userID int, err error) {
	query := `SELECT id, user_id, used_at IS NULL AND expires_at > NOW() FROM password_resets WHERE token_hash = $1`
	if lock {
		query += ` FOR UPDATE`
	}
	var valid bool
	err = q.QueryRowContext(ctx, query, hashToken(token)).Scan(&id, &userID, &valid)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, 0, errLinkUnknown
	}
	if err != nil {
		return 0, 0, err
	}
	if !valid {
		return 0, 0, errLinkUsed
	}
	return id, userID, nil
}

// LookupPasswordReset tells someone holding a password link whose it is.
func LookupPasswordReset(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		_, userID, err := findPasswordReset(r.Context(), db, r.URL.Query().Get("token"), false)
		if err != nil {
			writeLinkError(w, r, err)
			return
		}
		var info models.PasswordResetInfo
		if err := db.QueryRowContext(r.Context(), `SELECT email, name FROM users WHERE id = $1`, userID).Scan(&info.Email, &info.Name); err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, info)
	}
}

// ResetPasswordWithLink sets a new password with a password link, uses the
// link up and ends all sessions of the user.
func ResetPasswordWithLink(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.ResetPasswordWithLinkRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		hash, err := hashPassword(req.Password)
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

		_, userID, err := findPasswordReset(r.Context(), tx, req.Token, true)
		if err != nil {
			writeLinkError(w, r, err)
			return
		}
		var email string
		if err := tx.QueryRowContext(r.Context(), `UPDATE users SET password_hash = $1 WHERE id = $2 RETURNING email`, hash, userID).Scan(&email); err != nil {
			serverError(w, r, err)
			return
		}
		// Every open link of the user ends with this one.
		if _, err := tx.ExecContext(r.Context(), `UPDATE password_resets SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL`, userID); err != nil {
			serverError(w, r, err)
			return
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM sessions WHERE user_id = $1`, userID); err != nil {
			serverError(w, r, err)
			return
		}
		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}
		failedLogins.reset(email)
		w.WriteHeader(http.StatusNoContent)
	}
}
