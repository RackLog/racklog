package handlers

// Organizations, their members and invitations.

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/validation"
	"github.com/go-chi/chi/v5"
)

const invitationDuration = 14 * 24 * time.Hour

var (
	errInvitationInvalid = errors.New("this invitation is not valid any more")
	errAlreadyMember     = errors.New("you are already a member of this organization")
)

// createOrganization creates an organization owned by the given user.
func createOrganization(ctx context.Context, tx *sql.Tx, name, color string, ownerID int) (models.UserOrganization, error) {
	org := models.UserOrganization{Name: strings.TrimSpace(name), Role: RoleOwner, Color: strings.ToLower(color)}
	if err := tx.QueryRowContext(ctx, `INSERT INTO organizations (name, color) VALUES ($1, $2) RETURNING id`, org.Name, org.Color).Scan(&org.ID); err != nil {
		return org, err
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO memberships (user_id, organization_id, role) VALUES ($1, $2, $3)`, ownerID, org.ID, RoleOwner)
	return org, err
}

// decodeOrganizationRequest reads and validates an OrganizationRequest,
// including its optional color.
func decodeOrganizationRequest(r *http.Request) (validation.OrganizationRequest, error) {
	var req validation.OrganizationRequest
	if err := validation.DecodeAndValidate(r, &req); err != nil {
		return req, err
	}
	if req.Color != nil && !validation.IsColor(*req.Color) {
		return req, errors.New("color must be a #rrggbb color or empty")
	}
	return req, nil
}

// CreateOrganization creates a further organization for the signed-in user.
// Where registration is disabled only instance admins may do this.
func CreateOrganization(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		req, err := decodeOrganizationRequest(r)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		db := getDB()

		if !allowRegistration {
			var isAdmin bool
			if err := db.QueryRowContext(r.Context(), `SELECT is_instance_admin FROM users WHERE id = $1`, currentUserID(r)).Scan(&isAdmin); err != nil || !isAdmin {
				http.Error(w, "only an administrator of this installation can create organizations", http.StatusForbidden)
				return
			}
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		color := ""
		if req.Color != nil {
			color = *req.Color
		}
		org, err := createOrganization(r.Context(), tx, req.Name, color, currentUserID(r))
		if err == nil {
			err = tx.Commit()
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusCreated, org)
	}
}

// GetOrganization returns the organization of the request with its key
// numbers and newest inspections, for its dashboard.
func GetOrganization(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		org := models.OrganizationDetail{ID: currentOrganizationID(r), Role: currentRole(r), RecentChecks: []models.RecentCheck{}}
		err := db.QueryRowContext(r.Context(), `SELECT name, color, created_at FROM organizations WHERE id = $1`, org.ID).
			Scan(&org.Name, &org.Color, &org.CreatedAt)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		stats, err := organizationStats(r.Context(), db, []int{org.ID})
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		org.Stats = *stats[org.ID]

		rows, err := db.QueryContext(r.Context(),
			`SELECT c.id, c.date, c.result, m.id, COALESCE(NULLIF(m.alt_name, ''), m.tag_id, mt.name, ''), COALESCE(m.tag_id, ''), COALESCE(u.name, '')
			 FROM checks c
			 JOIN material m ON m.id = c.id_material
			 LEFT JOIN material_type mt ON mt.id = m.material_type_id
			 LEFT JOIN users u ON u.id = c.checked_by
			 WHERE c.organization_id = $1
			 ORDER BY c.date DESC, c.id DESC LIMIT 10`, org.ID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer rows.Close()
		for rows.Next() {
			var c models.RecentCheck
			if err := rows.Scan(&c.ID, &c.Date, &c.Result, &c.MaterialID, &c.MaterialName, &c.TagID, &c.CheckedByName); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			org.RecentChecks = append(org.RecentChecks, c)
		}
		if err := rows.Err(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, org)
	}
}

// UpdateOrganization renames the organization of the request and sets its
// color. Without "color" in the request the color stays as it is.
func UpdateOrganization(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		req, err := decodeOrganizationRequest(r)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		var color *string
		if req.Color != nil {
			lower := strings.ToLower(*req.Color)
			color = &lower
		}
		org := models.Organization{ID: currentOrganizationID(r), Name: strings.TrimSpace(req.Name)}
		err = getDB().QueryRowContext(r.Context(),
			`UPDATE organizations SET name = $1, color = COALESCE($2, color) WHERE id = $3 RETURNING color`,
			org.Name, color, org.ID,
		).Scan(&org.Color)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, org)
	}
}

// DeleteOrganization deletes the organization of the request with all its
// gear, inspections, groups, types, invitations and memberships. The request
// must repeat the organization's name exactly.
func DeleteOrganization(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.DeleteOrganizationRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		tx, err := getDB().BeginTx(r.Context(), nil)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		organizationID := currentOrganizationID(r)
		var name string
		// The lock keeps a concurrent rename from slipping past the check.
		if err := tx.QueryRowContext(r.Context(), `SELECT name FROM organizations WHERE id = $1 FOR UPDATE`, organizationID).Scan(&name); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if req.ConfirmName != name {
			http.Error(w, "confirm_name does not match the name of the organization", http.StatusBadRequest)
			return
		}

		// Children first, because most foreign keys do not cascade.
		tables := []string{"material_group_members", "material_groups", "checks", "material", "material_type", "invitations", "memberships"}
		// Installations upgraded from before groups may still have the old
		// link table, which also points at the organization.
		var hasLinks bool
		if err := tx.QueryRowContext(r.Context(), `SELECT to_regclass('material_links') IS NOT NULL`).Scan(&hasLinks); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if hasLinks {
			tables = append([]string{"material_links"}, tables...)
		}
		for _, table := range tables {
			if _, err := tx.ExecContext(r.Context(), `DELETE FROM `+table+` WHERE organization_id = $1`, organizationID); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
		}
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM organizations WHERE id = $1`, organizationID); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if err := tx.Commit(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// --- members ---------------------------------------------------------------

// ListMembers returns the members of the organization of the request.
func ListMembers(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rows, err := getDB().QueryContext(r.Context(),
			`SELECT u.id, u.name, u.email, m.role, m.created_at FROM memberships m
			 JOIN users u ON u.id = m.user_id
			 WHERE m.organization_id = $1 ORDER BY u.name, u.id`, currentOrganizationID(r))
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer rows.Close()

		members := []models.Member{}
		for rows.Next() {
			var m models.Member
			if err := rows.Scan(&m.UserID, &m.Name, &m.Email, &m.Role, &m.JoinedAt); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			members = append(members, m)
		}
		writeJSON(w, http.StatusOK, members)
	}
}

// memberForChange loads the target member's role and how many owners the
// organization has, locking the rows so two requests cannot both remove the
// last owner.
func memberForChange(ctx context.Context, tx *sql.Tx, organizationID, userID int) (role string, owners int, err error) {
	rows, err := tx.QueryContext(ctx, `SELECT user_id, role FROM memberships WHERE organization_id = $1 FOR UPDATE`, organizationID)
	if err != nil {
		return "", 0, err
	}
	defer rows.Close()

	for rows.Next() {
		var id int
		var r string
		if err := rows.Scan(&id, &r); err != nil {
			return "", 0, err
		}
		if r == RoleOwner {
			owners++
		}
		if id == userID {
			role = r
		}
	}
	if role == "" {
		return "", owners, sql.ErrNoRows
	}
	return role, owners, rows.Err()
}

// UpdateMember changes a member's role. Only owners may make or unmake
// owners, and an organization always keeps at least one owner.
func UpdateMember(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		targetID, err := strconv.Atoi(chi.URLParam(r, "userID"))
		if err != nil {
			http.Error(w, "invalid user id", http.StatusBadRequest)
			return
		}
		var req validation.UpdateMemberRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		tx, err := getDB().BeginTx(r.Context(), nil)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		organizationID := currentOrganizationID(r)
		oldRole, owners, err := memberForChange(r.Context(), tx, organizationID, targetID)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "member not found", http.StatusNotFound)
			return
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if (oldRole == RoleOwner || req.Role == RoleOwner) && currentRole(r) != RoleOwner {
			http.Error(w, "only an owner can change who is an owner", http.StatusForbidden)
			return
		}
		if oldRole == RoleOwner && req.Role != RoleOwner && owners == 1 {
			http.Error(w, "an organization needs at least one owner", http.StatusConflict)
			return
		}

		if _, err := tx.ExecContext(r.Context(), `UPDATE memberships SET role = $1 WHERE organization_id = $2 AND user_id = $3`, req.Role, organizationID, targetID); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if err := tx.Commit(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// RemoveMember removes a member from the organization. Admins can remove
// others; everyone can remove themselves, i.e. leave. The last owner stays.
func RemoveMember(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		targetID, err := strconv.Atoi(chi.URLParam(r, "userID"))
		if err != nil {
			http.Error(w, "invalid user id", http.StatusBadRequest)
			return
		}
		leaving := targetID == currentUserID(r)
		if !leaving && roleRank[currentRole(r)] < roleRank[RoleAdmin] {
			http.Error(w, "your role does not allow this", http.StatusForbidden)
			return
		}

		tx, err := getDB().BeginTx(r.Context(), nil)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		organizationID := currentOrganizationID(r)
		role, owners, err := memberForChange(r.Context(), tx, organizationID, targetID)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "member not found", http.StatusNotFound)
			return
		}
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if role == RoleOwner && !leaving && currentRole(r) != RoleOwner {
			http.Error(w, "only an owner can remove an owner", http.StatusForbidden)
			return
		}
		if role == RoleOwner && owners == 1 {
			http.Error(w, "an organization needs at least one owner", http.StatusConflict)
			return
		}

		if _, err := tx.ExecContext(r.Context(), `DELETE FROM memberships WHERE organization_id = $1 AND user_id = $2`, organizationID, targetID); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if err := tx.Commit(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// --- invitations -----------------------------------------------------------

// ListInvitations returns the invitations that can still be accepted.
func ListInvitations(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rows, err := getDB().QueryContext(r.Context(),
			`SELECT id, role, email, created_at, expires_at FROM invitations
			 WHERE organization_id = $1 AND accepted_at IS NULL AND expires_at > NOW()
			 ORDER BY created_at DESC`, currentOrganizationID(r))
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer rows.Close()

		invitations := []models.Invitation{}
		for rows.Next() {
			var inv models.Invitation
			if err := rows.Scan(&inv.ID, &inv.Role, &inv.Email, &inv.CreatedAt, &inv.ExpiresAt); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			invitations = append(invitations, inv)
		}
		writeJSON(w, http.StatusOK, invitations)
	}
}

// CreateInvitation creates an invitation link. The token is returned once and
// cannot be read again later, because only its hash is stored.
func CreateInvitation(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.CreateInvitationRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		token, hash, err := randomToken()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		inv := models.Invitation{Role: req.Role, Email: normalizeEmail(req.Email), Token: token, ExpiresAt: time.Now().Add(invitationDuration)}
		err = getDB().QueryRowContext(r.Context(),
			`INSERT INTO invitations (token_hash, organization_id, role, email, created_by, expires_at)
			 VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at`,
			hash, currentOrganizationID(r), inv.Role, inv.Email, currentUserID(r), inv.ExpiresAt,
		).Scan(&inv.ID, &inv.CreatedAt)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusCreated, inv)
	}
}

// DeleteInvitation withdraws an invitation.
func DeleteInvitation(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.Atoi(chi.URLParam(r, "id"))
		if err != nil {
			http.Error(w, "invalid invitation id", http.StatusBadRequest)
			return
		}
		if _, err := getDB().ExecContext(r.Context(), `DELETE FROM invitations WHERE id = $1 AND organization_id = $2`, id, currentOrganizationID(r)); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// LookupInvitation tells someone holding an invitation link what it is for,
// before they sign in or register.
func LookupInvitation(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var info struct {
			OrganizationName string `json:"organization_name"`
			Role             string `json:"role"`
			Email            string `json:"email"`
		}
		err := getDB().QueryRowContext(r.Context(),
			`SELECT o.name, i.role, i.email FROM invitations i
			 JOIN organizations o ON o.id = i.organization_id
			 WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.expires_at > NOW()`,
			hashToken(r.URL.Query().Get("token")),
		).Scan(&info.OrganizationName, &info.Role, &info.Email)
		if err != nil {
			http.Error(w, errInvitationInvalid.Error(), http.StatusNotFound)
			return
		}
		writeJSON(w, http.StatusOK, info)
	}
}

// acceptInvitation makes the user a member with the invitation's role and
// marks the invitation as used.
func acceptInvitation(ctx context.Context, tx *sql.Tx, token string, userID int) (models.UserOrganization, error) {
	var org models.UserOrganization
	var invitationID int
	err := tx.QueryRowContext(ctx,
		`SELECT i.id, o.id, o.name, o.color, i.role FROM invitations i
		 JOIN organizations o ON o.id = i.organization_id
		 WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.expires_at > NOW()
		 FOR UPDATE OF i`, hashToken(token),
	).Scan(&invitationID, &org.ID, &org.Name, &org.Color, &org.Role)
	if errors.Is(err, sql.ErrNoRows) {
		return org, errInvitationInvalid
	}
	if err != nil {
		return org, err
	}

	res, err := tx.ExecContext(ctx,
		`INSERT INTO memberships (user_id, organization_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
		userID, org.ID, org.Role)
	if err != nil {
		return org, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return org, errAlreadyMember
	}
	_, err = tx.ExecContext(ctx, `UPDATE invitations SET accepted_at = NOW() WHERE id = $1`, invitationID)
	return org, err
}

func writeInvitationError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errInvitationInvalid):
		http.Error(w, err.Error(), http.StatusNotFound)
	case errors.Is(err, errAlreadyMember):
		http.Error(w, err.Error(), http.StatusConflict)
	default:
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}

// AcceptInvitation lets a signed-in user join the organization of an
// invitation.
func AcceptInvitation(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.AcceptInvitationRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		tx, err := getDB().BeginTx(r.Context(), nil)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		org, err := acceptInvitation(r.Context(), tx, req.Token, currentUserID(r))
		if err == nil {
			err = tx.Commit()
		}
		if err != nil {
			writeInvitationError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, org)
	}
}
