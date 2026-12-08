package handlers

// Settings of the installation, and the rules that follow from them: who may
// register and who may create organizations.

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync/atomic"

	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/validation"
)

// queryer is what *sql.DB and *sql.Tx have in common.
type queryer interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// lastRegistrationOpen is the effective registration_open as last read from
// the database. GET /config has no database at hand and answers from it;
// until the first read it falls back to the environment.
var lastRegistrationOpen atomic.Pointer[bool]

// registrationOpenNow is what GET /config reports.
func registrationOpenNow() bool {
	if registrationLockedByEnv {
		return allowRegistration
	}
	if v := lastRegistrationOpen.Load(); v != nil {
		return *v
	}
	return allowRegistration
}

// loadSettings returns the settings of the installation and creates the row
// with the defaults from the environment when it is missing. When
// ALLOW_REGISTRATION is set it decides registration_open.
func loadSettings(ctx context.Context, q queryer) (models.InstanceSettings, error) {
	creation := models.OrganizationCreationPermitted
	if allowRegistration {
		creation = models.OrganizationCreationEveryone
	}
	if _, err := q.ExecContext(ctx,
		`INSERT INTO instance_settings (id, registration_open, organization_creation) VALUES (1, $1, $2)
		 ON CONFLICT (id) DO NOTHING`, allowRegistration, creation); err != nil {
		return models.InstanceSettings{}, err
	}

	var s models.InstanceSettings
	var max sql.NullInt64
	err := q.QueryRowContext(ctx,
		`SELECT registration_open, organization_creation, default_can_create_organizations, default_max_organizations, notice, imprint
		 FROM instance_settings WHERE id = 1`,
	).Scan(&s.RegistrationOpen, &s.OrganizationCreation, &s.DefaultCanCreateOrganizations, &max, &s.Notice, &s.Imprint)
	if err != nil {
		return s, err
	}
	s.DefaultMaxOrganizations = nullIntPtr(max)
	if registrationLockedByEnv {
		s.RegistrationOpen = allowRegistration
		s.RegistrationLockedByEnv = true
	}
	open := s.RegistrationOpen
	lastRegistrationOpen.Store(&open)
	return s, nil
}

func nullIntPtr(v sql.NullInt64) *int {
	if !v.Valid {
		return nil
	}
	n := int(v.Int64)
	return &n
}

// adminLevel is the level of the user in the admin area, from their flags.
func adminLevel(isInstanceAdmin, isUserManager bool) string {
	switch {
	case isInstanceAdmin:
		return models.AdminLevelFull
	case isUserManager:
		return models.AdminLevelUsers
	}
	return models.AdminLevelNone
}

// canCreateOrganization reports whether the user may create another
// organization: instance admins always, everyone else depending on the
// setting organization_creation, their right and their limit of owned
// organizations. Disabled users never.
func canCreateOrganization(ctx context.Context, q queryer, userID int, settings models.InstanceSettings) (bool, error) {
	var isAdmin, canCreate, disabled bool
	var max sql.NullInt64
	var owned int
	err := q.QueryRowContext(ctx,
		`SELECT u.is_instance_admin, u.can_create_organizations, u.max_organizations, u.disabled_at IS NOT NULL,
		        (SELECT COUNT(*) FROM memberships m WHERE m.user_id = u.id AND m.role = 'owner')
		 FROM users u WHERE u.id = $1`, userID,
	).Scan(&isAdmin, &canCreate, &max, &disabled, &owned)
	if err != nil {
		return false, err
	}
	if disabled {
		return false, nil
	}
	if isAdmin {
		return true, nil
	}
	switch settings.OrganizationCreation {
	case models.OrganizationCreationEveryone:
	case models.OrganizationCreationPermitted:
		if !canCreate {
			return false, nil
		}
	default:
		return false, nil
	}
	return !max.Valid || int64(owned) < max.Int64, nil
}

// logAdminEvent writes an entry of the admin log. The names of the actor and
// the target are copied, so that the entry still reads after they are gone.
func logAdminEvent(ctx context.Context, q queryer, actorID int, action string, targetUserID, targetOrganizationID *int, targetName string, details map[string]any) error {
	if details == nil {
		details = map[string]any{}
	}
	raw, err := json.Marshal(details)
	if err != nil {
		return err
	}
	var actor *int
	if actorID != 0 {
		actor = &actorID
	}
	_, err = q.ExecContext(ctx,
		`INSERT INTO admin_events (actor_id, actor_name, action, target_user_id, target_organization_id, target_name, details)
		 VALUES ($1, COALESCE((SELECT name FROM users WHERE id = $1), ''), $2, $3, $4, $5, $6)`,
		actor, action, targetUserID, targetOrganizationID, targetName, string(raw))
	return err
}

// AdminGetSettings returns the settings of the installation.
func AdminGetSettings(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		s, err := loadSettings(r.Context(), getDB())
		if err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, s)
	}
}

// AdminUpdateSettings changes the settings of the installation.
// registration_open is ignored while ALLOW_REGISTRATION decides it.
func AdminUpdateSettings(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.UpdateInstanceSettingsRequest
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

		before, err := loadSettings(r.Context(), tx)
		if err != nil {
			serverError(w, r, err)
			return
		}
		// The stored value, which the environment may hide.
		var storedOpen bool
		if err := tx.QueryRowContext(r.Context(), `SELECT registration_open FROM instance_settings WHERE id = 1 FOR UPDATE`).Scan(&storedOpen); err != nil {
			serverError(w, r, err)
			return
		}
		open := req.RegistrationOpen
		if registrationLockedByEnv {
			open = storedOpen
		}
		if _, err := tx.ExecContext(r.Context(),
			`UPDATE instance_settings SET registration_open = $1, organization_creation = $2,
			        default_can_create_organizations = $3, default_max_organizations = $4, notice = $5, imprint = $6, updated_at = NOW()
			 WHERE id = 1`,
			open, req.OrganizationCreation, req.DefaultCanCreateOrganizations, req.DefaultMaxOrganizations,
			strings.TrimSpace(req.Notice), strings.TrimSpace(req.Imprint),
		); err != nil {
			serverError(w, r, err)
			return
		}
		after, err := loadSettings(r.Context(), tx)
		if err != nil {
			serverError(w, r, err)
			return
		}
		if err := logAdminEvent(r.Context(), tx, currentUserID(r), models.AdminActionSettingsUpdate, nil, nil, "",
			map[string]any{"before": before, "after": after}); err != nil {
			serverError(w, r, err)
			return
		}
		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, after)
	}
}

// GetImprint returns the legal notice (Impressum) of the installation. It is
// public: visitors who are not signed in must be able to read it.
func GetImprint(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var imprint string
		err := getDB().QueryRowContext(r.Context(), `SELECT imprint FROM instance_settings WHERE id = 1`).Scan(&imprint)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"imprint": imprint})
	}
}
