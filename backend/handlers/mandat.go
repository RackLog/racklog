package handlers

import (
	"database/sql"
	"encoding/json"
	"github.com/RackLog/racklog/backend/models"
	"net/http"
)

// GetMandats returns a list of all mandates
func GetMandats(db *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rows, err := db.Query("SELECT id, name, is_default FROM mandates ORDER BY is_default DESC, name")
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer rows.Close()

		var mandates []models.Mandate
		for rows.Next() {
			var m models.Mandate
			if err := rows.Scan(&m.ID, &m.Name, &m.IsDefault); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			mandates = append(mandates, m)
		}
		json.NewEncoder(w).Encode(mandates)
	}
}

// CreateMandate creates a new mandate
func CreateMandate(db *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var m models.Mandate
		if err := json.NewDecoder(r.Body).Decode(&m); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		var id int
		err := db.QueryRow("INSERT INTO mandates (name) VALUES ($1) RETURNING id", m.Name).Scan(&id)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		m.ID = id
		json.NewEncoder(w).Encode(m)
	}
}

// SetDefaultMandate sets a mandate as the default
func SetDefaultMandate(db *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ID int `json:"id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		tx, err := db.Begin()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		// Clear all default flags
		if _, err := tx.Exec("UPDATE mandates SET is_default = FALSE"); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		// Set the new default
		res, err := tx.Exec("UPDATE mandates SET is_default = TRUE WHERE id = $1", req.ID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		affected, _ := res.RowsAffected()
		if affected == 0 {
			http.Error(w, "mandate not found", http.StatusNotFound)
			return
		}

		if err := tx.Commit(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.WriteHeader(http.StatusOK)
		json.NewEncoder(w).Encode(map[string]string{"status": "success"})
	}
}
