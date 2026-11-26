package handlers

// The instance admin area, /api/admin/... It has two levels: user managers
// (is_user_manager) manage users, platform invitations and see the
// organizations and the log; full instance admins (is_instance_admin) may
// also delete users and organizations, set owners and change the settings.
// Admins see key numbers of organizations only, never their gear.

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/validation"
	"github.com/go-chi/chi/v5"
)

var (
	errLastInstanceAdmin = errors.New("this is the last instance admin of the installation")
	errUserNotFound      = errors.New("user not found")
)

// RequireInstanceAdmin lets a request pass only if the signed-in user, read
// from the database on every request, is at least at `level`
// (models.AdminLevelUsers or models.AdminLevelFull) and not disabled. It puts
// "admin_level" into the request context. Use it behind AuthMiddleware.
func RequireInstanceAdmin(getDB func() *sql.DB, level string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var isAdmin, isManager, disabled bool
			err := getDB().QueryRowContext(r.Context(),
				`SELECT is_instance_admin, is_user_manager, disabled_at IS NOT NULL FROM users WHERE id = $1`, currentUserID(r),
			).Scan(&isAdmin, &isManager, &disabled)
			if errors.Is(err, sql.ErrNoRows) {
				http.Error(w, "user not found", http.StatusUnauthorized)
				return
			}
			if err != nil {
				serverError(w, r, err)
				return
			}
			have := adminLevel(isAdmin, isManager)
			if disabled || have == models.AdminLevelNone || (level == models.AdminLevelFull && have != models.AdminLevelFull) {
				http.Error(w, "only an administrator of this installation can do this", http.StatusForbidden)
				return
			}
			ctx := context.WithValue(r.Context(), "admin_level", have)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

func currentAdminLevel(r *http.Request) string {
	level, _ := r.Context().Value("admin_level").(string)
	return level
}

func intParam(r *http.Request, name string) (int, bool) {
	id, err := strconv.Atoi(chi.URLParam(r, name))
	return id, err == nil && id > 0
}

// adminTarget is a user an admin acts on, locked for the change.
type adminTarget struct {
	id              int
	name            string
	email           string
	isInstanceAdmin bool
	isUserManager   bool
	disabled        bool
}

// lockTarget loads and locks the user an admin acts on. User managers may not
// act on full instance admins, otherwise they could take over their account.
func lockTarget(w http.ResponseWriter, r *http.Request, tx *sql.Tx) (adminTarget, bool) {
	t := adminTarget{}
	id, ok := intParam(r, "id")
	if !ok {
		http.Error(w, "invalid user id", http.StatusBadRequest)
		return t, false
	}
	err := tx.QueryRowContext(r.Context(),
		`SELECT id, name, email, is_instance_admin, is_user_manager, disabled_at IS NOT NULL FROM users WHERE id = $1 FOR UPDATE`, id,
	).Scan(&t.id, &t.name, &t.email, &t.isInstanceAdmin, &t.isUserManager, &t.disabled)
	if errors.Is(err, sql.ErrNoRows) {
		http.Error(w, errUserNotFound.Error(), http.StatusNotFound)
		return t, false
	}
	if err != nil {
		serverError(w, r, err)
		return t, false
	}
	if t.isInstanceAdmin && currentAdminLevel(r) != models.AdminLevelFull {
		http.Error(w, "only a full instance admin can change an instance admin", http.StatusForbidden)
		return t, false
	}
	return t, true
}

// isLastInstanceAdmin reports whether the user is the only instance admin
// that is not disabled. It locks the admins, so two requests cannot both
// remove one of the last two.
func isLastInstanceAdmin(ctx context.Context, tx *sql.Tx, userID int) (bool, error) {
	rows, err := tx.QueryContext(ctx, `SELECT id FROM users WHERE is_instance_admin AND disabled_at IS NULL FOR UPDATE`)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	found, others := false, 0
	for rows.Next() {
		var id int
		if err := rows.Scan(&id); err != nil {
			return false, err
		}
		if id == userID {
			found = true
		} else {
			others++
		}
	}
	return found && others == 0, rows.Err()
}

// adminAction runs fn in a transaction on the locked target user and answers
// 204, or what fn wrote when it returns false.
func adminAction(getDB func() *sql.DB, fn func(w http.ResponseWriter, r *http.Request, tx *sql.Tx, t adminTarget) bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		tx, err := getDB().BeginTx(r.Context(), nil)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()
		t, ok := lockTarget(w, r, tx)
		if !ok || !fn(w, r, tx, t) {
			return
		}
		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// AdminListUsers lists the users of the installation. ?q= searches name and
// email.
func AdminListUsers(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := strings.TrimSpace(r.URL.Query().Get("q"))
		pattern := "%" + strings.NewReplacer(`\`, `\\`, "%", `\%`, "_", `\_`).Replace(q) + "%"
		rows, err := getDB().QueryContext(r.Context(),
			`SELECT u.id, u.email, u.name, u.created_at, u.last_login_at, u.disabled_at,
			        u.is_instance_admin, u.is_user_manager, u.can_create_organizations, u.max_organizations,
			        COUNT(m.organization_id),
			        COUNT(m.organization_id) FILTER (WHERE m.role = 'owner'),
			        COALESCE(MAX(CASE m.role WHEN 'owner' THEN 4 WHEN 'admin' THEN 3 WHEN 'inspector' THEN 2 WHEN 'viewer' THEN 1 END), 0)
			 FROM users u
			 LEFT JOIN memberships m ON m.user_id = u.id
			 WHERE $1 = '' OR u.name ILIKE $2 OR u.email ILIKE $2
			 GROUP BY u.id
			 ORDER BY u.name, u.id
			 LIMIT 1000`, q, pattern)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer rows.Close()

		roles := map[int]string{4: RoleOwner, 3: RoleAdmin, 2: RoleInspector, 1: RoleViewer}
		users := []models.AdminUser{}
		for rows.Next() {
			var u models.AdminUser
			var max sql.NullInt64
			var rank int
			if err := rows.Scan(&u.ID, &u.Email, &u.Name, &u.CreatedAt, &u.LastLoginAt, &u.DisabledAt,
				&u.IsInstanceAdmin, &u.IsUserManager, &u.CanCreateOrganizations, &max,
				&u.Organizations, &u.OwnedOrganizations, &rank); err != nil {
				serverError(w, r, err)
				return
			}
			u.MaxOrganizations = nullIntPtr(max)
			u.HighestRole = roles[rank]
			users = append(users, u)
		}
		if err := rows.Err(); err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, users)
	}
}

// AdminSetUserRights sets the instance-wide rights of a user. Only full
// instance admins change the admin flags. Changing one's own rights needs
// confirm_self, and the last instance admin keeps the flag.
func AdminSetUserRights(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.UpdateUserRightsRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		adminAction(getDB, func(w http.ResponseWriter, r *http.Request, tx *sql.Tx, t adminTarget) bool {
			if (req.IsInstanceAdmin != t.isInstanceAdmin || req.IsUserManager != t.isUserManager) && currentAdminLevel(r) != models.AdminLevelFull {
				http.Error(w, "only a full instance admin can change the admin rights", http.StatusForbidden)
				return false
			}
			if t.id == currentUserID(r) && !req.ConfirmSelf {
				http.Error(w, "changing your own rights needs confirm_self", http.StatusBadRequest)
				return false
			}
			if t.isInstanceAdmin && !req.IsInstanceAdmin {
				last, err := isLastInstanceAdmin(r.Context(), tx, t.id)
				if err != nil {
					serverError(w, r, err)
					return false
				}
				if last {
					http.Error(w, errLastInstanceAdmin.Error(), http.StatusConflict)
					return false
				}
			}
			if _, err := tx.ExecContext(r.Context(),
				`UPDATE users SET is_instance_admin = $1, is_user_manager = $2, can_create_organizations = $3, max_organizations = $4 WHERE id = $5`,
				req.IsInstanceAdmin, req.IsUserManager, req.CanCreateOrganizations, req.MaxOrganizations, t.id); err != nil {
				serverError(w, r, err)
				return false
			}
			rights := models.UserRights{
				IsInstanceAdmin: req.IsInstanceAdmin, IsUserManager: req.IsUserManager,
				CanCreateOrganizations: req.CanCreateOrganizations, MaxOrganizations: req.MaxOrganizations,
			}
			if err := logAdminEvent(r.Context(), tx, currentUserID(r), models.AdminActionUserRights, &t.id, nil, t.name,
				map[string]any{"rights": rights}); err != nil {
				serverError(w, r, err)
				return false
			}
			return true
		})(w, r)
	}
}

// AdminLogoutUser ends all sessions of a user. Their access token runs out
// within minutes.
func AdminLogoutUser(getDB func() *sql.DB) http.HandlerFunc {
	return adminAction(getDB, func(w http.ResponseWriter, r *http.Request, tx *sql.Tx, t adminTarget) bool {
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM sessions WHERE user_id = $1`, t.id); err != nil {
			serverError(w, r, err)
			return false
		}
		if err := logAdminEvent(r.Context(), tx, currentUserID(r), models.AdminActionUserLogout, &t.id, nil, t.name, nil); err != nil {
			serverError(w, r, err)
			return false
		}
		return true
	})
}

// AdminDisableUser disables a user and ends their sessions. Their
// memberships and inspections stay.
func AdminDisableUser(getDB func() *sql.DB) http.HandlerFunc {
	return adminAction(getDB, func(w http.ResponseWriter, r *http.Request, tx *sql.Tx, t adminTarget) bool {
		if t.isInstanceAdmin {
			last, err := isLastInstanceAdmin(r.Context(), tx, t.id)
			if err != nil {
				serverError(w, r, err)
				return false
			}
			if last {
				http.Error(w, errLastInstanceAdmin.Error(), http.StatusConflict)
				return false
			}
		}
		if _, err := tx.ExecContext(r.Context(), `UPDATE users SET disabled_at = COALESCE(disabled_at, NOW()) WHERE id = $1`, t.id); err != nil {
			serverError(w, r, err)
			return false
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM sessions WHERE user_id = $1`, t.id); err != nil {
			serverError(w, r, err)
			return false
		}
		if err := logAdminEvent(r.Context(), tx, currentUserID(r), models.AdminActionUserDisable, &t.id, nil, t.name, nil); err != nil {
			serverError(w, r, err)
			return false
		}
		return true
	})
}

// AdminEnableUser lifts the disabling of a user.
func AdminEnableUser(getDB func() *sql.DB) http.HandlerFunc {
	return adminAction(getDB, func(w http.ResponseWriter, r *http.Request, tx *sql.Tx, t adminTarget) bool {
		if _, err := tx.ExecContext(r.Context(), `UPDATE users SET disabled_at = NULL WHERE id = $1`, t.id); err != nil {
			serverError(w, r, err)
			return false
		}
		if err := logAdminEvent(r.Context(), tx, currentUserID(r), models.AdminActionUserEnable, &t.id, nil, t.name, nil); err != nil {
			serverError(w, r, err)
			return false
		}
		return true
	})
}

// AdminDeleteUser deletes a user. It fails while the user is the only owner
// of an organization, and names those organizations. Inspections keep their
// entry, without the inspector.
func AdminDeleteUser(getDB func() *sql.DB) http.HandlerFunc {
	return adminAction(getDB, func(w http.ResponseWriter, r *http.Request, tx *sql.Tx, t adminTarget) bool {
		if t.isInstanceAdmin {
			last, err := isLastInstanceAdmin(r.Context(), tx, t.id)
			if err != nil {
				serverError(w, r, err)
				return false
			}
			if last {
				http.Error(w, errLastInstanceAdmin.Error(), http.StatusConflict)
				return false
			}
		}
		rows, err := tx.QueryContext(r.Context(),
			`SELECT o.id, o.name FROM memberships m
			 JOIN organizations o ON o.id = m.organization_id
			 WHERE m.user_id = $1 AND m.role = 'owner'
			   AND NOT EXISTS (SELECT 1 FROM memberships x WHERE x.organization_id = m.organization_id AND x.role = 'owner' AND x.user_id <> $1)
			 ORDER BY o.name, o.id`, t.id)
		if err != nil {
			serverError(w, r, err)
			return false
		}
		type namedOrg struct {
			ID   int    `json:"id"`
			Name string `json:"name"`
		}
		sole := []namedOrg{}
		for rows.Next() {
			var o namedOrg
			if err := rows.Scan(&o.ID, &o.Name); err != nil {
				rows.Close()
				serverError(w, r, err)
				return false
			}
			sole = append(sole, o)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			serverError(w, r, err)
			return false
		}
		if len(sole) > 0 {
			writeJSON(w, http.StatusConflict, map[string]any{
				"error":         "the user is the only owner of organizations",
				"organizations": sole,
			})
			return false
		}
		// Logged first: the actor may be the user who goes.
		if err := logAdminEvent(r.Context(), tx, currentUserID(r), models.AdminActionUserDelete, &t.id, nil, t.name,
			map[string]any{"email": t.email}); err != nil {
			serverError(w, r, err)
			return false
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM users WHERE id = $1`, t.id); err != nil {
			serverError(w, r, err)
			return false
		}
		return true
	})
}
