package handlers

// Collections: areas the gear of an organization is split into, e.g. a high
// ropes course and tree care. A piece of gear is in at most one.

import (
	"database/sql"
	"net/http"
	"strconv"
	"strings"

	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/validation"
	"github.com/go-chi/chi/v5"
)

const collectionColumns = `c.id, c.name, c.color, c.position, c.created_at, c.organization_id,
	(SELECT COUNT(*) FROM material m WHERE m.collection_id = c.id AND m.organization_id = c.organization_id)`

func scanCollection(row interface{ Scan(...any) error }) (models.Collection, error) {
	var c models.Collection
	err := row.Scan(&c.ID, &c.Name, &c.Color, &c.Position, &c.CreatedAt, &c.OrganizationID, &c.MaterialCount)
	return c, err
}

// readCollection decodes and checks a collection request; it answers the
// request itself if the request is invalid.
func readCollection(w http.ResponseWriter, r *http.Request) (validation.CollectionRequest, bool) {
	var req validation.CollectionRequest
	if err := validation.DecodeAndValidate(r, &req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return req, false
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		http.Error(w, "name is required", http.StatusBadRequest)
		return req, false
	}
	if !validation.IsColor(req.Color) {
		http.Error(w, "color must be #rrggbb or empty", http.StatusBadRequest)
		return req, false
	}
	return req, true
}

// GetCollections lists the collections, by position then name, with MaterialCount. Viewer.
func GetCollections(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		rows, err := getDB().QueryContext(r.Context(),
			`SELECT `+collectionColumns+` FROM collections c WHERE c.organization_id = $1 ORDER BY c.position, c.name`, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer rows.Close()
		list := make([]models.Collection, 0)
		for rows.Next() {
			c, err := scanCollection(rows)
			if err != nil {
				serverError(w, r, err)
				return
			}
			list = append(list, c)
		}
		if err := rows.Err(); err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, list)
	}
}

// CreateCollection {name, color} → 201 models.Collection. 409 on a duplicate name. Admin.
// A new collection goes to the end of the list.
func CreateCollection(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		req, ok := readCollection(w, r)
		if !ok {
			return
		}
		row := getDB().QueryRowContext(r.Context(), `
WITH c AS (
	INSERT INTO collections (organization_id, name, color, position)
	VALUES ($1, $2, $3, (SELECT COALESCE(MAX(position), -1) + 1 FROM collections WHERE organization_id = $1))
	RETURNING *
)
SELECT c.id, c.name, c.color, c.position, c.created_at, c.organization_id, 0 FROM c`,
			organizationID, req.Name, req.Color)
		c, err := scanCollection(row)
		if err != nil {
			if isUniqueConstraint(err) {
				http.Error(w, "a collection with this name exists already", http.StatusConflict)
				return
			}
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusCreated, c)
	}
}

// UpdateCollection {name, color} → 200 models.Collection. Admin.
func UpdateCollection(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		id, err := strconv.Atoi(chi.URLParam(r, "id"))
		if err != nil {
			http.Error(w, "invalid id", http.StatusBadRequest)
			return
		}
		req, ok := readCollection(w, r)
		if !ok {
			return
		}
		db := getDB()
		res, err := db.ExecContext(r.Context(),
			`UPDATE collections SET name = $1, color = $2 WHERE id = $3 AND organization_id = $4`,
			req.Name, req.Color, id, organizationID)
		if err != nil {
			if isUniqueConstraint(err) {
				http.Error(w, "a collection with this name exists already", http.StatusConflict)
				return
			}
			serverError(w, r, err)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			http.Error(w, "collection not found", http.StatusNotFound)
			return
		}
		c, err := scanCollection(db.QueryRowContext(r.Context(),
			`SELECT `+collectionColumns+` FROM collections c WHERE c.id = $1 AND c.organization_id = $2`, id, organizationID))
		if err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, c)
	}
}

// DeleteCollection → 204; its gear is left without a collection. Admin.
func DeleteCollection(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		id, err := strconv.Atoi(chi.URLParam(r, "id"))
		if err != nil {
			http.Error(w, "invalid id", http.StatusBadRequest)
			return
		}
		// ON DELETE SET NULL takes the gear out of the collection.
		res, err := getDB().ExecContext(r.Context(),
			`DELETE FROM collections WHERE id = $1 AND organization_id = $2`, id, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			http.Error(w, "collection not found", http.StatusNotFound)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// OrderCollections {ids: [...]} sets position by the order given → 204. Admin.
// IDs of other organizations are refused; collections left out keep their
// position after the ones listed.
func OrderCollections(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		var req validation.OrderCollectionsRequest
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
		for i, id := range req.IDs {
			res, err := tx.ExecContext(r.Context(),
				`UPDATE collections SET position = $1 WHERE id = $2 AND organization_id = $3`, i, id, organizationID)
			if err != nil {
				serverError(w, r, err)
				return
			}
			if n, _ := res.RowsAffected(); n == 0 {
				http.Error(w, "collection not found", http.StatusBadRequest)
				return
			}
		}
		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// requireCollection reports whether the collection belongs to the
// organization, and answers the request with 400 if it does not. 0 means no
// collection and always passes.
func requireCollection(w http.ResponseWriter, r *http.Request, db *sql.DB, collectionID, organizationID int) bool {
	if collectionID == 0 {
		return true
	}
	var exists bool
	err := db.QueryRowContext(r.Context(),
		`SELECT EXISTS(SELECT 1 FROM collections WHERE id = $1 AND organization_id = $2)`,
		collectionID, organizationID).Scan(&exists)
	if err != nil {
		serverError(w, r, err)
		return false
	}
	if !exists {
		http.Error(w, "collection not found", http.StatusBadRequest)
	}
	return exists
}

// nullableCollection stores "no collection" (0) as NULL.
func nullableCollection(id int) sql.NullInt64 {
	return sql.NullInt64{Int64: int64(id), Valid: id != 0}
}
