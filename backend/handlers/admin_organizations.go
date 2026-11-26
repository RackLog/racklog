package handlers

// Organizations, the log and the overview of the admin area. Key numbers
// only: no gear, no inspections.

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/validation"
	"github.com/lib/pq"
)

// AdminListOrganizations lists all organizations with their key numbers.
func AdminListOrganizations(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		rows, err := db.QueryContext(r.Context(),
			`SELECT o.id, o.name, o.color, o.created_at,
			        COALESCE((SELECT array_agg(u.name ORDER BY u.name) FROM memberships m JOIN users u ON u.id = m.user_id
			                  WHERE m.organization_id = o.id AND m.role = 'owner'), '{}'),
			        (SELECT MAX(c.date) FROM checks c WHERE c.organization_id = o.id)
			 FROM organizations o ORDER BY o.name, o.id`)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer rows.Close()
		organizations := []models.AdminOrganization{}
		for rows.Next() {
			var o models.AdminOrganization
			var owners pq.StringArray
			if err := rows.Scan(&o.ID, &o.Name, &o.Color, &o.CreatedAt, &owners, &o.LastCheck); err != nil {
				serverError(w, r, err)
				return
			}
			o.OwnerNames = []string(owners)
			if o.OwnerNames == nil {
				o.OwnerNames = []string{}
			}
			organizations = append(organizations, o)
		}
		if err := rows.Err(); err != nil {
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
		for i := range organizations {
			s := stats[organizations[i].ID]
			organizations[i].Members = s.Members
			organizations[i].ActiveGear = s.Active
			organizations[i].Overdue = s.Overdue
		}
		writeJSON(w, http.StatusOK, organizations)
	}
}

// lockOrganization loads and locks an organization of the URL.
func lockOrganization(w http.ResponseWriter, r *http.Request, tx *sql.Tx) (id int, name string, ok bool) {
	id, ok = intParam(r, "id")
	if !ok {
		http.Error(w, "invalid organization id", http.StatusBadRequest)
		return 0, "", false
	}
	err := tx.QueryRowContext(r.Context(), `SELECT name FROM organizations WHERE id = $1 FOR UPDATE`, id).Scan(&name)
	if errors.Is(err, sql.ErrNoRows) {
		http.Error(w, "organization not found", http.StatusNotFound)
		return 0, "", false
	}
	if err != nil {
		serverError(w, r, err)
		return 0, "", false
	}
	return id, name, true
}

// AdminSetOwner makes a user owner of an organization, e.g. of one whose
// owner was deleted. A member keeps their membership with the new role.
func AdminSetOwner(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.SetOrganizationOwnerRequest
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
		id, name, ok := lockOrganization(w, r, tx)
		if !ok {
			return
		}
		var userName string
		err = tx.QueryRowContext(r.Context(), `SELECT name FROM users WHERE id = $1`, req.UserID).Scan(&userName)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, errUserNotFound.Error(), http.StatusNotFound)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}
		if _, err := tx.ExecContext(r.Context(),
			`INSERT INTO memberships (user_id, organization_id, role) VALUES ($1, $2, $3)
			 ON CONFLICT (user_id, organization_id) DO UPDATE SET role = EXCLUDED.role`,
			req.UserID, id, RoleOwner); err != nil {
			serverError(w, r, err)
			return
		}
		if err := logAdminEvent(r.Context(), tx, currentUserID(r), models.AdminActionOrganizationOwner, &req.UserID, &id, name,
			map[string]any{"user_name": userName}); err != nil {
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

// AdminDeleteOrganization deletes an organization with everything in it.
// The request must repeat its name exactly.
func AdminDeleteOrganization(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req validation.DeleteOrganizationRequest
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
		id, name, ok := lockOrganization(w, r, tx)
		if !ok {
			return
		}
		if req.ConfirmName != name {
			http.Error(w, "confirm_name does not match the name of the organization", http.StatusBadRequest)
			return
		}
		if err := deleteOrganizationTx(r.Context(), tx, id); err != nil {
			serverError(w, r, err)
			return
		}
		if err := logAdminEvent(r.Context(), tx, currentUserID(r), models.AdminActionOrganizationDelete, nil, &id, name, nil); err != nil {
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

// AdminListEvents returns the admin log, newest first. ?user_id= and
// ?organization_id= filter it, ?limit= (at most 500) and ?before_id= page it.
func AdminListEvents(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		optional := func(name string) (*int, bool) {
			v := query.Get(name)
			if v == "" {
				return nil, true
			}
			n, err := strconv.Atoi(v)
			if err != nil || n < 0 {
				return nil, false
			}
			return &n, true
		}
		userID, ok1 := optional("user_id")
		organizationID, ok2 := optional("organization_id")
		beforeID, ok3 := optional("before_id")
		limitPtr, ok4 := optional("limit")
		if !ok1 || !ok2 || !ok3 || !ok4 {
			http.Error(w, "invalid filter", http.StatusBadRequest)
			return
		}
		limit := 100
		if limitPtr != nil && *limitPtr > 0 {
			limit = min(*limitPtr, 500)
		}

		rows, err := getDB().QueryContext(r.Context(),
			`SELECT id, created_at, actor_id, actor_name, action, target_user_id, target_organization_id, target_name, details
			 FROM admin_events
			 WHERE ($1::int IS NULL OR target_user_id = $1 OR actor_id = $1)
			   AND ($2::int IS NULL OR target_organization_id = $2)
			   AND ($3::int IS NULL OR id < $3)
			 ORDER BY id DESC LIMIT $4`, userID, organizationID, beforeID, limit)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer rows.Close()
		events := []models.AdminEvent{}
		for rows.Next() {
			var e models.AdminEvent
			var actor, targetUser, targetOrg sql.NullInt64
			var details []byte
			if err := rows.Scan(&e.ID, &e.CreatedAt, &actor, &e.ActorName, &e.Action, &targetUser, &targetOrg, &e.TargetName, &details); err != nil {
				serverError(w, r, err)
				return
			}
			e.ActorID, e.TargetUserID, e.TargetOrganizationID = nullIntPtr(actor), nullIntPtr(targetUser), nullIntPtr(targetOrg)
			if err := json.Unmarshal(details, &e.Details); err != nil || e.Details == nil {
				e.Details = map[string]any{}
			}
			events = append(events, e)
		}
		if err := rows.Err(); err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, events)
	}
}

// overviewWeeks is how many weeks of inspections the overview shows.
const overviewWeeks = 26

// AdminOverview is the start page of the admin area.
func AdminOverview(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		ctx := r.Context()
		o := models.InstanceOverview{
			ChecksPerWeek: []models.WeekCount{}, MostActive: []models.NamedOrganization{}, WithoutOwner: []models.NamedOrganization{},
			Inactive: []models.NamedOrganization{}, UsersWithoutOrganization: []models.NamedUser{},
		}

		err := db.QueryRowContext(ctx, `SELECT
			(SELECT COUNT(*) FROM users), (SELECT COUNT(*) FROM organizations),
			(SELECT COUNT(*) FROM material), (SELECT COUNT(*) FROM checks),
			(SELECT COUNT(*) FROM users WHERE created_at >= NOW() - INTERVAL '30 days'),
			(SELECT COUNT(*) FROM organizations WHERE created_at >= NOW() - INTERVAL '30 days'),
			(SELECT COUNT(*) FROM material WHERE created_at >= NOW() - INTERVAL '30 days'),
			(SELECT COUNT(*) FROM checks WHERE date >= NOW() - INTERVAL '30 days'),
			(SELECT COUNT(*) FROM instance_invitations WHERE revoked_at IS NULL AND redeemed_at IS NULL AND expires_at > NOW()),
			pg_database_size(current_database())`,
		).Scan(&o.Totals.Users, &o.Totals.Organizations, &o.Totals.Gear, &o.Totals.Checks,
			&o.Last30Days.Users, &o.Last30Days.Organizations, &o.Last30Days.Gear, &o.Last30Days.Checks,
			&o.OpenInvitations, &o.System.DatabaseBytes)
		if err != nil {
			serverError(w, r, err)
			return
		}

		rows, err := db.QueryContext(ctx,
			`SELECT to_char(w.week, 'YYYY-MM-DD'), COUNT(c.id)
			 FROM generate_series(date_trunc('week', NOW()) - make_interval(weeks => $1 - 1), date_trunc('week', NOW()), INTERVAL '1 week') AS w(week)
			 LEFT JOIN checks c ON c.date >= w.week AND c.date < w.week + INTERVAL '1 week'
			 GROUP BY w.week ORDER BY w.week`, overviewWeeks)
		if err != nil {
			serverError(w, r, err)
			return
		}
		for rows.Next() {
			var wc models.WeekCount
			if err := rows.Scan(&wc.Week, &wc.Count); err != nil {
				rows.Close()
				serverError(w, r, err)
				return
			}
			o.ChecksPerWeek = append(o.ChecksPerWeek, wc)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			serverError(w, r, err)
			return
		}

		lists := []struct {
			query string
			into  *[]models.NamedOrganization
		}{
			{`SELECT o.id, o.name, COUNT(c.id), MAX(c.date) FROM organizations o
			  JOIN checks c ON c.organization_id = o.id AND c.date >= NOW() - INTERVAL '30 days'
			  GROUP BY o.id ORDER BY COUNT(c.id) DESC, o.name LIMIT 5`, &o.MostActive},
			{`SELECT o.id, o.name, 0, (SELECT MAX(date) FROM checks WHERE organization_id = o.id) FROM organizations o
			  WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.organization_id = o.id AND m.role = 'owner')
			  ORDER BY o.name, o.id`, &o.WithoutOwner},
			{`SELECT o.id, o.name, 0, l.last FROM organizations o
			  LEFT JOIN LATERAL (SELECT MAX(date) AS last FROM checks WHERE organization_id = o.id) l ON TRUE
			  WHERE COALESCE(l.last, o.created_at) < NOW() - INTERVAL '1 year'
			  ORDER BY COALESCE(l.last, o.created_at), o.id`, &o.Inactive},
		}
		for _, l := range lists {
			rows, err := db.QueryContext(ctx, l.query)
			if err != nil {
				serverError(w, r, err)
				return
			}
			for rows.Next() {
				var n models.NamedOrganization
				if err := rows.Scan(&n.ID, &n.Name, &n.Checks30d, &n.LastCheck); err != nil {
					rows.Close()
					serverError(w, r, err)
					return
				}
				*l.into = append(*l.into, n)
			}
			rows.Close()
			if err := rows.Err(); err != nil {
				serverError(w, r, err)
				return
			}
		}

		rows, err = db.QueryContext(ctx,
			`SELECT u.id, u.name, u.email FROM users u
			 WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id)
			 ORDER BY u.name, u.id LIMIT 200`)
		if err != nil {
			serverError(w, r, err)
			return
		}
		for rows.Next() {
			var u models.NamedUser
			if err := rows.Scan(&u.ID, &u.Name, &u.Email); err != nil {
				rows.Close()
				serverError(w, r, err)
				return
			}
			o.UsersWithoutOrganization = append(o.UsersWithoutOrganization, u)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			serverError(w, r, err)
			return
		}

		o.System.Version = racklogVersion
		o.System.LastBackupAt = lastBackup(backupDir)
		writeJSON(w, http.StatusOK, o)
	}
}

// lastBackup returns when the newest file in the backup directory was
// written, or nil when there is no directory or no file.
func lastBackup(dir string) *time.Time {
	if dir == "" {
		return nil
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	var newest *time.Time
	for _, e := range entries {
		if e.IsDir() || e.Name()[0] == '.' {
			continue
		}
		info, err := os.Stat(filepath.Join(dir, e.Name()))
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		if t := info.ModTime(); newest == nil || t.After(*newest) {
			newest = &t
		}
	}
	return newest
}
