package handlers

// Photos of inspections: at most one per inspection, kept in the database.

import (
	"database/sql"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/RackLog/racklog/backend/models"
	"github.com/go-chi/chi/v5"
)

// MaxPhotoBytes limits one photo. The app scales photos down to well below it.
const MaxPhotoBytes = 5 << 20

var photoTypes = map[string]bool{"image/jpeg": true, "image/png": true, "image/webp": true}

const photoColumns = `p.id, p.check_id, p.content_type, p.size_bytes, p.created_at`

func scanPhoto(row interface{ Scan(...any) error }) (models.CheckPhoto, error) {
	var p models.CheckPhoto
	err := row.Scan(&p.ID, &p.CheckID, &p.ContentType, &p.SizeBytes, &p.CreatedAt)
	return p, err
}

// UploadCheckPhoto: POST /api/checks/photo?client_id=<uuid>, multipart field
// "photo". Inspector. 201 models.CheckPhoto; 200 with the existing one when the
// inspection already has a photo (repeat-safe); 404 when no inspection of the
// organization has that client_id (yet); 413 above 5 MB; 415 for non-images.
func UploadCheckPhoto(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID := currentOrganizationID(r)

		clientID := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("client_id")))
		if !uuidPattern.MatchString(clientID) {
			http.Error(w, "a valid client_id is required", http.StatusBadRequest)
			return
		}

		var checkID int
		err := db.QueryRowContext(r.Context(),
			`SELECT id FROM checks WHERE organization_id = $1 AND client_id = $2`, organizationID, clientID).Scan(&checkID)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "inspection not found", http.StatusNotFound)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}

		// Repeat-safe: a second attempt gets the photo of the first.
		existing, err := scanPhoto(db.QueryRowContext(r.Context(),
			`SELECT `+photoColumns+` FROM check_photos p WHERE p.check_id = $1`, checkID))
		if err == nil {
			writeJSON(w, http.StatusOK, existing)
			return
		}
		if !errors.Is(err, sql.ErrNoRows) {
			serverError(w, r, err)
			return
		}

		// Room for the multipart framing around the image.
		r.Body = http.MaxBytesReader(w, r.Body, MaxPhotoBytes+64<<10)
		file, _, err := r.FormFile("photo")
		if err != nil {
			var tooLarge *http.MaxBytesError
			if errors.As(err, &tooLarge) {
				http.Error(w, "the photo is too large", http.StatusRequestEntityTooLarge)
				return
			}
			http.Error(w, "the multipart field \"photo\" is required", http.StatusBadRequest)
			return
		}
		defer file.Close()
		data, err := io.ReadAll(io.LimitReader(file, MaxPhotoBytes+1))
		if err != nil {
			http.Error(w, "the photo could not be read", http.StatusBadRequest)
			return
		}
		if len(data) > MaxPhotoBytes {
			http.Error(w, "the photo is too large", http.StatusRequestEntityTooLarge)
			return
		}
		contentType := http.DetectContentType(data)
		if !photoTypes[contentType] {
			http.Error(w, "only JPEG, PNG and WebP images are accepted", http.StatusUnsupportedMediaType)
			return
		}

		var createdBy any
		if id := currentUserID(r); id != 0 {
			createdBy = id
		}
		// ON CONFLICT: a parallel attempt stored it first; answer with that one.
		var photo models.CheckPhoto
		photo, err = scanPhoto(db.QueryRowContext(r.Context(),
			`INSERT INTO check_photos AS p (check_id, organization_id, content_type, size_bytes, data, created_by)
			 VALUES ($1, $2, $3, $4, $5, $6)
			 ON CONFLICT (check_id) DO NOTHING
			 RETURNING `+photoColumns,
			checkID, organizationID, contentType, len(data), data, createdBy))
		if errors.Is(err, sql.ErrNoRows) {
			existing, err := scanPhoto(db.QueryRowContext(r.Context(),
				`SELECT `+photoColumns+` FROM check_photos p WHERE p.check_id = $1`, checkID))
			if err != nil {
				serverError(w, r, err)
				return
			}
			writeJSON(w, http.StatusOK, existing)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusCreated, photo)
	}
}

// GetMaterialPhotos: GET /api/materials/{id}/photos → []models.CheckPhoto. Viewer.
func GetMaterialPhotos(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.Atoi(chi.URLParam(r, "id"))
		if err != nil {
			http.Error(w, "invalid material id", http.StatusBadRequest)
			return
		}
		db := getDB()
		organizationID := currentOrganizationID(r)

		var exists bool
		if err := db.QueryRowContext(r.Context(),
			`SELECT EXISTS (SELECT 1 FROM material WHERE id = $1 AND organization_id = $2)`, id, organizationID).Scan(&exists); err != nil {
			serverError(w, r, err)
			return
		}
		if !exists {
			http.Error(w, "material not found", http.StatusNotFound)
			return
		}

		rows, err := db.QueryContext(r.Context(),
			`SELECT `+photoColumns+` FROM check_photos p
			 JOIN checks c ON c.id = p.check_id
			 WHERE c.id_material = $1 AND p.organization_id = $2 AND c.organization_id = $2
			 ORDER BY p.id`, id, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer rows.Close()
		photos := []models.CheckPhoto{}
		for rows.Next() {
			p, err := scanPhoto(rows)
			if err != nil {
				serverError(w, r, err)
				return
			}
			photos = append(photos, p)
		}
		if err := rows.Err(); err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, photos)
	}
}

// GetPhoto: GET /api/photos/{id} → the image bytes with its content type. Viewer.
func GetPhoto(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.Atoi(chi.URLParam(r, "id"))
		if err != nil {
			http.Error(w, "invalid photo id", http.StatusBadRequest)
			return
		}
		var contentType string
		var data []byte
		err = getDB().QueryRowContext(r.Context(),
			`SELECT content_type, data FROM check_photos WHERE id = $1 AND organization_id = $2`,
			id, currentOrganizationID(r)).Scan(&contentType, &data)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "photo not found", http.StatusNotFound)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}
		w.Header().Set("Content-Type", contentType)
		w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		w.Header().Set("X-Content-Type-Options", "nosniff")
		// A photo never changes; only its deletion ends it.
		w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
		w.WriteHeader(http.StatusOK)
		w.Write(data)
	}
}

// DeletePhoto: DELETE /api/photos/{id} → 204. Inspector.
func DeletePhoto(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.Atoi(chi.URLParam(r, "id"))
		if err != nil {
			http.Error(w, "invalid photo id", http.StatusBadRequest)
			return
		}
		res, err := getDB().ExecContext(r.Context(),
			`DELETE FROM check_photos WHERE id = $1 AND organization_id = $2`, id, currentOrganizationID(r))
		if err != nil {
			serverError(w, r, err)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			http.Error(w, "photo not found", http.StatusNotFound)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}
