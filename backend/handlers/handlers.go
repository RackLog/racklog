package handlers

import (
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/validation"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jung-kurt/gofpdf"
)

func GetMaterialTypes(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		rows, err := db.Query("SELECT id, name, check_interval_days FROM material_type WHERE organization_id = $1 ORDER BY name", organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer rows.Close()

		var types []models.MaterialType
		for rows.Next() {
			var mt models.MaterialType
			var checkIntervalDays sql.NullInt32
			if err := rows.Scan(&mt.ID, &mt.Name, &checkIntervalDays); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			if checkIntervalDays.Valid {
				interval := int(checkIntervalDays.Int32)
				mt.CheckIntervalDays = &interval
			}
			types = append(types, mt)
		}
		json.NewEncoder(w).Encode(types)
	}
}

func CreateMaterialType(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		var req validation.CreateMaterialTypeRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		var id int
		err := db.QueryRow("INSERT INTO material_type (name, check_interval_days, organization_id) VALUES ($1, $2, $3) RETURNING id", req.Name, req.CheckIntervalDays, organizationID).Scan(&id)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		mt := models.MaterialType{
			ID:                id,
			Name:              req.Name,
			CheckIntervalDays: req.CheckIntervalDays,
			OrganizationID:    organizationID,
		}
		json.NewEncoder(w).Encode(mt)
	}
}

func UpdateMaterialType(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		id, _ := strconv.Atoi(chi.URLParam(r, "id"))
		var req validation.UpdateMaterialTypeRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		_, err := db.Exec("UPDATE material_type SET name = $1, check_interval_days = $2 WHERE id = $3 AND organization_id = $4", req.Name, req.CheckIntervalDays, id, organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusOK)
	}
}

func DeleteMaterialType(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		id, _ := strconv.Atoi(chi.URLParam(r, "id"))
		_, err := db.Exec("DELETE FROM material_type WHERE id = $1 AND organization_id = $2", id, organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusOK)
	}
}

func SearchMaterials(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		queryParams := r.URL.Query()
		conditions := make([]string, 0)
		args := make([]interface{}, 0)
		argCount := 1

		conditions = append(conditions, fmt.Sprintf("m.organization_id = $%d", argCount))
		args = append(args, organizationID)
		argCount++

		if uuid := strings.TrimSpace(queryParams.Get("uuid")); uuid != "" {
			conditions = append(conditions, fmt.Sprintf("LOWER(m.uuid) = LOWER($%d)", argCount))
			args = append(args, uuid)
			argCount++
		}

		if altName := strings.TrimSpace(queryParams.Get("alt_name")); altName != "" {
			conditions = append(conditions, fmt.Sprintf("LOWER(COALESCE(m.alt_name, '')) LIKE $%d", argCount))
			args = append(args, "%"+strings.ToLower(altName)+"%")
			argCount++
		}

		if search := strings.TrimSpace(queryParams.Get("q")); search != "" {
			like := "%" + strings.ToLower(search) + "%"
			conditions = append(conditions, fmt.Sprintf("(LOWER(m.uuid) LIKE $%d OR LOWER(COALESCE(m.alt_name, '')) LIKE $%d)", argCount, argCount+1))
			args = append(args, like, like)
			argCount += 2
		}

		if activeParam := strings.TrimSpace(queryParams.Get("active")); activeParam != "" {
			active, err := strconv.ParseBool(activeParam)
			if err != nil {
				http.Error(w, "invalid active value", http.StatusBadRequest)
				return
			}
			conditions = append(conditions, fmt.Sprintf("m.active = $%d", argCount))
			args = append(args, active)
			argCount++
		}

		if mt := strings.TrimSpace(queryParams.Get("material_type_id")); mt != "" {
			materialTypeID, err := strconv.Atoi(mt)
			if err != nil {
				http.Error(w, "invalid material_type_id", http.StatusBadRequest)
				return
			}
			conditions = append(conditions, fmt.Sprintf("m.material_type_id = $%d", argCount))
			args = append(args, materialTypeID)
			argCount++
		}

		if overdueParam := strings.TrimSpace(queryParams.Get("overdue")); overdueParam != "" {
			overdue, err := strconv.ParseBool(overdueParam)
			if err != nil {
				http.Error(w, "invalid overdue value", http.StatusBadRequest)
				return
			}
			if overdue {
				conditions = append(conditions, "mt.check_interval_days IS NOT NULL AND last_checks.last_check_date IS NOT NULL AND (last_checks.last_check_date + INTERVAL '1 day' * mt.check_interval_days) < NOW()")
			}
		}

		limit := 50
		if limitParam := strings.TrimSpace(queryParams.Get("limit")); limitParam != "" {
			parsedLimit, err := strconv.Atoi(limitParam)
			if err != nil || parsedLimit <= 0 {
				http.Error(w, "invalid limit", http.StatusBadRequest)
				return
			}
			if parsedLimit > 10000 {
				parsedLimit = 10000
			}
			limit = parsedLimit
		}

		offset := 0
		if offsetParam := strings.TrimSpace(queryParams.Get("offset")); offsetParam != "" {
			parsedOffset, err := strconv.Atoi(offsetParam)
			if err != nil || parsedOffset < 0 {
				http.Error(w, "invalid offset", http.StatusBadRequest)
				return
			}
			offset = parsedOffset
		}

		query := `
SELECT m.id, m.uuid, m.alt_name, m.material_type_id, m.created_at, m.active, mt.name,
       last_checks.last_check_date,
       m.info, m.production_date, mt.check_interval_days,
       EXISTS(
           SELECT 1 FROM material_group_members mgm2
           WHERE mgm2.material_id = m.id AND mgm2.organization_id = m.organization_id
       ) as has_links,
       MIN(mgm.group_id) as group_id
FROM material m
LEFT JOIN material_type mt ON m.material_type_id = mt.id
LEFT JOIN material_group_members mgm ON m.id = mgm.material_id AND mgm.organization_id = m.organization_id
LEFT JOIN (
    SELECT id_material, MAX(date) as last_check_date
    FROM checks
    GROUP BY id_material
) last_checks ON m.id = last_checks.id_material`
		if len(conditions) > 0 {
			query += " WHERE " + strings.Join(conditions, " AND ")
		}
		query += fmt.Sprintf(`
GROUP BY m.id, m.uuid, m.alt_name, m.material_type_id, m.created_at, m.active, mt.name, last_checks.last_check_date, m.info, m.production_date, mt.check_interval_days
ORDER BY m.created_at DESC LIMIT $%d OFFSET $%d`, argCount, argCount+1)

		args = append(args, limit, offset)

		rows, err := db.QueryContext(r.Context(), query, args...)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer rows.Close()

		materials := make([]models.MaterialSummary, 0)
		for rows.Next() {
			var summary models.MaterialSummary
			var altName sql.NullString
			var createdAt sql.NullTime
			var lastCheckDateStr sql.NullString
			var info sql.NullString
			var productionDate sql.NullString
			var checkIntervalDays sql.NullInt32
			var groupID sql.NullInt32
			if err := rows.Scan(&summary.ID, &summary.UUID, &altName, &summary.MaterialTypeID, &createdAt, &summary.Active, &summary.MaterialTypeName, &lastCheckDateStr, &info, &productionDate, &checkIntervalDays, &summary.HasLinks, &groupID); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			if groupID.Valid {
				groupIDInt := int(groupID.Int32)
				summary.GroupID = &groupIDInt
			}
			if altName.Valid {
				summary.AltName = altName.String
			}
			if createdAt.Valid {
				summary.CreatedAt = createdAt.Time
			}
			if info.Valid {
				summary.Info = info.String
			}
			if productionDate.Valid {
				summary.ProductionDate = productionDate.String
			}
			if lastCheckDateStr.Valid && lastCheckDateStr.String != "" {
				// Parse the date string returned by SQLite
				// SQLite returns dates as strings, try multiple formats
				formats := []string{
					"2006-01-02 15:04:05.999999999-07:00",
					"2006-01-02 15:04:05-07:00",
					"2006-01-02 15:04:05.999999999",
					"2006-01-02 15:04:05",
					time.RFC3339,
				}
				for _, format := range formats {
					if parsedTime, err := time.Parse(format, lastCheckDateStr.String); err == nil {
						summary.LastCheckDate = &parsedTime
						break
					}
				}
			}
			// Calculate overdue status
			summary.IsOverdue = false
			if summary.LastCheckDate != nil && checkIntervalDays.Valid && summary.Active {
				dueDate := summary.LastCheckDate.AddDate(0, 0, int(checkIntervalDays.Int32))
				if time.Now().After(dueDate) {
					summary.IsOverdue = true
				}
			}
			materials = append(materials, summary)
		}

		if err := rows.Err(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(materials)
	}
}

func GetMaterial(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		id, err := strconv.Atoi(chi.URLParam(r, "id"))
		if err != nil {
			http.Error(w, "invalid id", http.StatusBadRequest)
			return
		}

		detail, err := fetchMaterialDetail(r.Context(), db, id)
		if err != nil {
			if err == sql.ErrNoRows {
				http.Error(w, "material not found", http.StatusNotFound)
				return
			}
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(detail)
	}
}

func CreateMaterial(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		var req validation.CreateMaterialRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		initialResult := strings.TrimSpace(req.InitialCheckResult)
		if initialResult == "" {
			initialResult = "Passed"
		}

		initialDate := time.Now().UTC()
		if trimmedDate := strings.TrimSpace(req.InitialCheckDate); trimmedDate != "" {
			if parsed, err := parseFlexibleTimestamp(trimmedDate); err == nil {
				initialDate = parsed
			}
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		var materialID int
		err = tx.QueryRowContext(r.Context(),
			`INSERT INTO material (uuid, alt_name, material_type_id, created_at, active, info, production_date, organization_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
			req.UUID, req.AltName, req.MaterialTypeID, time.Now(), true, req.Info, req.ProductionDate, organizationID,
		).Scan(&materialID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		_, err = insertCheck(r.Context(), tx, initialDate, initialResult, materialID, organizationID)
		if err != nil {
			log.Printf("CreateMaterial: failed to insert initial check: %v", err)
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		if initialResult == "Discarded" {
			_, err = tx.ExecContext(r.Context(), `UPDATE material SET active = $1 WHERE id = $2`, false, materialID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
		}

		if err := tx.Commit(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		detail, err := fetchMaterialDetail(r.Context(), db, materialID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(detail)
	}
}

func UpdateMaterial(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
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

		var req validation.UpdateMaterialRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		query := "UPDATE material SET alt_name = $1, material_type_id = $2, info = $3, production_date = $4 WHERE id = $5 AND organization_id = $6"
		args := []interface{}{req.AltName, req.MaterialTypeID, req.Info, req.ProductionDate, id, organizationID}

		// If UUID is provided, include it in the update
		if req.UUID != "" {
			query = "UPDATE material SET uuid = $1, alt_name = $2, material_type_id = $3, info = $4, production_date = $5 WHERE id = $6 AND organization_id = $7"
			args = []interface{}{req.UUID, req.AltName, req.MaterialTypeID, req.Info, req.ProductionDate, id, organizationID}
		}

		res, err := tx.ExecContext(r.Context(), query, args...)
		if err != nil {
			if isUniqueConstraint(err) {
				http.Error(w, "material with this uuid already exists", http.StatusConflict)
				return
			}
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		affected, err := res.RowsAffected()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if affected == 0 {
			http.Error(w, "material not found", http.StatusNotFound)
			return
		}

		// If UUID was updated (swapped), add a check
		if req.UUID != "" {
			_, err = insertCheck(r.Context(), tx, time.Now().UTC(), "Passed", id, organizationID)
			if err != nil {
				log.Printf("UpdateMaterial: failed to insert check after UUID swap: %v", err)
				// Don't fail the entire operation for check insertion failure
			}
		}

		if err := tx.Commit(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		detail, err := fetchMaterialDetail(r.Context(), db, id)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(detail)
	}
}

func DeleteMaterial(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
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

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		// Check if material is in a group to clean up later
		var groupID int
		err = tx.QueryRowContext(r.Context(), `SELECT group_id FROM material_group_members WHERE material_id = $1 AND organization_id = $2`, id, organizationID).Scan(&groupID)
		if err != nil && err != sql.ErrNoRows {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		if _, err := tx.ExecContext(r.Context(), `DELETE FROM checks WHERE id_material = $1 AND organization_id = $2`, id, organizationID); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		// Remove from any groups (explicitly, though cascade might handle it, we need to be sure for logic below)
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM material_group_members WHERE material_id = $1 AND organization_id = $2`, id, organizationID); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		res, err := tx.ExecContext(r.Context(), `DELETE FROM material WHERE id = $1 AND organization_id = $2`, id, organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		affected, err := res.RowsAffected()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if affected == 0 {
			http.Error(w, "material not found", http.StatusNotFound)
			return
		}

		// Check if group needs to be deleted (if it has < 2 members left)
		if groupID > 0 {
			var count int
			err = tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM material_group_members WHERE group_id = $1 AND organization_id = $2`, groupID, organizationID).Scan(&count)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			if count < 2 {
				_, err = tx.ExecContext(r.Context(), `DELETE FROM material_groups WHERE id = $1 AND organization_id = $2`, groupID, organizationID)
				if err != nil {
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return
				}
			}
		}

		if err := tx.Commit(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "deleted"})
	}
}

func AddCheck(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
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

		var req validation.AddCheckRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		checkResult := strings.TrimSpace(req.Result)
		if checkResult == "" {
			checkResult = "Passed"
		}

		checkDate := time.Now().UTC()
		if trimmed := strings.TrimSpace(req.Date); trimmed != "" {
			if parsed, err := parseFlexibleTimestamp(trimmed); err == nil {
				checkDate = parsed
			}
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		var exists bool
		err = tx.QueryRowContext(r.Context(), `SELECT EXISTS(SELECT 1 FROM material WHERE id = $1 AND organization_id = $2)`, id, organizationID).Scan(&exists)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if !exists {
			http.Error(w, "material not found", http.StatusNotFound)
			return
		}

		checkID, err := insertCheck(r.Context(), tx, checkDate, checkResult, id, organizationID)
		if err != nil {
			log.Printf("AddCheck: failed to insert check: %v", err)
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		if checkResult == "Discarded" {
			_, err = tx.ExecContext(r.Context(), `UPDATE material SET active = $1 WHERE id = $2`, false, id)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}

			// Check if material is in a group
			var groupID int
			err = tx.QueryRowContext(r.Context(), `SELECT group_id FROM material_group_members WHERE material_id = $1 AND organization_id = $2`, id, organizationID).Scan(&groupID)
			if err != nil && err != sql.ErrNoRows {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}

			// Remove material from all groups when discarded
			_, err = tx.ExecContext(r.Context(), `DELETE FROM material_group_members WHERE material_id = $1 AND organization_id = $2`, id, organizationID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}

			// Clean up group if needed
			if groupID > 0 {
				var count int
				err = tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM material_group_members WHERE group_id = $1 AND organization_id = $2`, groupID, organizationID).Scan(&count)
				if err != nil {
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return
				}
				if count < 2 {
					_, err = tx.ExecContext(r.Context(), `DELETE FROM material_groups WHERE id = $1 AND organization_id = $2`, groupID, organizationID)
					if err != nil {
						http.Error(w, err.Error(), http.StatusInternalServerError)
						return
					}
				}
			}
		}

		if err := tx.Commit(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(map[string]int{"id": checkID})
	}
}

func ImportCSV(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		if err := r.ParseMultipartForm(10 << 20); err != nil {
			http.Error(w, "failed to parse multipart form", http.StatusBadRequest)
			return
		}

		file, _, err := r.FormFile("file")
		if err != nil {
			http.Error(w, "file is required", http.StatusBadRequest)
			return
		}
		defer file.Close()

		materialTypeIDStr := r.FormValue("material_type_id")
		if materialTypeIDStr == "" {
			http.Error(w, "material_type_id is required", http.StatusBadRequest)
			return
		}
		materialTypeID, err := strconv.Atoi(materialTypeIDStr)
		if err != nil {
			http.Error(w, "invalid material_type_id", http.StatusBadRequest)
			return
		}

		createdAtStr := r.FormValue("created_at")
		createdAt := time.Now().UTC()
		if createdAtStr != "" {
			createdAt, err = time.Parse(time.RFC3339, createdAtStr)
			if err != nil {
				http.Error(w, "invalid created_at format (expected RFC3339)", http.StatusBadRequest)
				return
			}
		}

		result, err := importFromCSV(db, file, materialTypeID, createdAt, organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(result)
	}
}

func ExportPDF(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		startDateStr := r.URL.Query().Get("start_date")
		endDateStr := r.URL.Query().Get("end_date")
		title := r.URL.Query().Get("title")

		if startDateStr == "" || endDateStr == "" {
			http.Error(w, "start_date and end_date are required", http.StatusBadRequest)
			return
		}
		if title == "" {
			title = "Export"
		}

		startDate, err := time.Parse("2006-01-02", startDateStr)
		if err != nil {
			http.Error(w, "invalid start_date format (expected YYYY-MM-DD)", http.StatusBadRequest)
			return
		}

		endDate, err := time.Parse("2006-01-02", endDateStr)
		if err != nil {
			http.Error(w, "invalid end_date format (expected YYYY-MM-DD)", http.StatusBadRequest)
			return
		}

		// The end date is a whole day: include inspections made during it.
		endDate = endDate.Add(24*time.Hour - time.Nanosecond)

		pdfBytes, err := generatePDFBytes(db, startDate, endDate, title, organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		if len(pdfBytes) == 0 {
			http.Error(w, "no data found in the specified timeframe", http.StatusNotFound)
			return
		}

		// Stream PDF as download
		safeTitle := strings.ReplaceAll(title, " ", "-")
		filename := fmt.Sprintf("%s.pdf", safeTitle)
		w.Header().Set("Content-Type", "application/pdf")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"%s\"", filename))
		w.Header().Set("Content-Length", strconv.Itoa(len(pdfBytes)))
		w.Write(pdfBytes)
	}
}

func GetStatistics(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		startDateStr := r.URL.Query().Get("start_date")
		endDateStr := r.URL.Query().Get("end_date")

		if startDateStr == "" || endDateStr == "" {
			http.Error(w, "start_date and end_date are required", http.StatusBadRequest)
			return
		}

		startDate, err := time.Parse("2006-01-02", startDateStr)
		if err != nil {
			http.Error(w, "invalid start_date format (expected YYYY-MM-DD)", http.StatusBadRequest)
			return
		}

		endDate, err := time.Parse("2006-01-02", endDateStr)
		if err != nil {
			http.Error(w, "invalid end_date format (expected YYYY-MM-DD)", http.StatusBadRequest)
			return
		}

		// The end date is a whole day: include inspections made during it.
		endDate = endDate.Add(24*time.Hour - time.Nanosecond)

		stats, err := getStatistics(db, startDate, endDate, organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		detailed, err := getDetailedChecks(db, startDate, endDate, organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]interface{}{
			"summary":  stats,
			"detailed": detailed,
		})
	}
}

func ToggleMaterialActive(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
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

		var req validation.ToggleMaterialActiveRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		// Use transaction to ensure atomicity
		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		// Update material active status
		res, err := tx.ExecContext(r.Context(), `UPDATE material SET active = $1 WHERE id = $2 AND organization_id = $3`, req.Active, id, organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		affected, err := res.RowsAffected()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if affected == 0 {
			http.Error(w, "material not found", http.StatusNotFound)
			return
		}

		// If deactivating, remove from group and cleanup
		if !req.Active {
			// Check if material is in a group
			var groupID int
			err = tx.QueryRowContext(r.Context(), `SELECT group_id FROM material_group_members WHERE material_id = $1 AND organization_id = $2`, id, organizationID).Scan(&groupID)
			if err != nil && err != sql.ErrNoRows {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}

			if groupID > 0 {
				// Remove material from group
				_, err = tx.ExecContext(r.Context(), `DELETE FROM material_group_members WHERE material_id = $1 AND organization_id = $2`, id, organizationID)
				if err != nil {
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return
				}

				// Check remaining members
				var count int
				err = tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM material_group_members WHERE group_id = $1 AND organization_id = $2`, groupID, organizationID).Scan(&count)
				if err != nil {
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return
				}
				if count < 2 {
					_, err = tx.ExecContext(r.Context(), `DELETE FROM material_groups WHERE id = $1 AND organization_id = $2`, groupID, organizationID)
					if err != nil {
						http.Error(w, err.Error(), http.StatusInternalServerError)
						return
					}
				}
			}
		}

		// If reactivating (setting active = true), remove the most recent discard check
		if req.Active {
			_, err = tx.ExecContext(r.Context(), `
				DELETE FROM checks
				WHERE id = (
					SELECT c.id
					FROM checks c
					WHERE c.id_material = $1 AND c.organization_id = $2 AND c.result = 'Discarded'
					ORDER BY c.date DESC
					LIMIT 1
				)`, id, organizationID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
		}

		// Commit transaction
		if err := tx.Commit(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		detail, err := fetchMaterialDetail(r.Context(), db, id)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(detail)
	}
}

func BulkUpdateMaterials(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}

		var req validation.BulkUpdateMaterialsRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		// Build the update query dynamically based on provided fields
		setParts := []string{}
		args := []interface{}{}
		argCount := 1

		if req.MaterialTypeID > 0 {
			setParts = append(setParts, fmt.Sprintf("material_type_id = $%d", argCount))
			args = append(args, req.MaterialTypeID)
			argCount++
		}

		if req.Info != "" {
			setParts = append(setParts, fmt.Sprintf("info = $%d", argCount))
			args = append(args, req.Info)
			argCount++
		}

		if req.ProductionDate != "" {
			setParts = append(setParts, fmt.Sprintf("production_date = $%d", argCount))
			args = append(args, req.ProductionDate)
			argCount++
		}

		if len(setParts) == 0 {
			http.Error(w, "at least one field must be provided for update", http.StatusBadRequest)
			return
		}

		// Create placeholders for UUIDs
		uuidPlaceholders := make([]string, len(req.UUIDs))
		for i := range req.UUIDs {
			uuidPlaceholders[i] = fmt.Sprintf("$%d", argCount)
			args = append(args, req.UUIDs[i])
			argCount++
		}

		query := fmt.Sprintf("UPDATE material SET %s WHERE uuid = ANY(ARRAY[%s]) AND organization_id = $%d",
			strings.Join(setParts, ", "),
			strings.Join(uuidPlaceholders, ","),
			argCount) // organization_id
		args = append(args, organizationID)

		res, err := db.ExecContext(r.Context(), query, args...)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		affected, err := res.RowsAffected()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]interface{}{
			"updated_count": affected,
			"uuids":         req.UUIDs,
		})
	}
}

func fetchMaterialDetail(ctx context.Context, db *sql.DB, id int) (models.MaterialDetail, error) {
	organizationID, ok := ctx.Value("organization_id").(int)
	if !ok {
		return models.MaterialDetail{}, fmt.Errorf("organization_id not found in context")
	}
	query := `
SELECT m.id, m.uuid, m.alt_name, m.material_type_id, m.created_at, m.active, mt.name, m.info, m.production_date, m.organization_id,
       mgm.group_id, mt.check_interval_days
FROM material m
LEFT JOIN material_type mt ON m.material_type_id = mt.id
LEFT JOIN material_group_members mgm ON m.id = mgm.material_id AND mgm.organization_id = m.organization_id
WHERE m.id = $1 AND m.organization_id = $2`

	row := db.QueryRowContext(ctx, query, id, organizationID)

	var detail models.MaterialDetail
	var altName sql.NullString
	var createdAt sql.NullTime
	var info sql.NullString
	var productionDate sql.NullString
	var materialTypeName sql.NullString
	var groupID sql.NullInt32
	var checkIntervalDays sql.NullInt32
	if err := row.Scan(&detail.ID, &detail.UUID, &altName, &detail.MaterialTypeID, &createdAt, &detail.Active, &materialTypeName, &info, &productionDate, &detail.OrganizationID, &groupID, &checkIntervalDays); err != nil {
		return detail, err
	}
	if altName.Valid {
		detail.AltName = altName.String
	}
	if createdAt.Valid {
		detail.CreatedAt = createdAt.Time
	}
	if materialTypeName.Valid {
		detail.MaterialTypeName = materialTypeName.String
	}
	if info.Valid {
		detail.Info = info.String
	}
	if productionDate.Valid {
		detail.ProductionDate = productionDate.String
	}
	if groupID.Valid {
		groupIDInt := int(groupID.Int32)
		detail.GroupID = &groupIDInt
	}

	checksRows, err := db.QueryContext(ctx, `SELECT c.id, c.date, c.result, c.id_material, c.organization_id, COALESCE(u.name, '')
		FROM checks c LEFT JOIN users u ON u.id = c.checked_by
		WHERE c.id_material = $1 AND c.organization_id = $2 ORDER BY c.date DESC`, id, organizationID)
	if err != nil {
		return detail, err
	}
	defer checksRows.Close()

	for checksRows.Next() {
		var check models.Check
		var date sql.NullTime
		if err := checksRows.Scan(&check.ID, &date, &check.Result, &check.MaterialID, &check.OrganizationID, &check.CheckedByName); err != nil {
			return detail, err
		}
		if date.Valid {
			check.Date = date.Time
		}
		detail.Checks = append(detail.Checks, check)
	}

	if err := checksRows.Err(); err != nil {
		return detail, err
	}

	// The checks are sorted newest first. Same overdue rule as SearchMaterials.
	if len(detail.Checks) > 0 && !detail.Checks[0].Date.IsZero() {
		lastCheck := detail.Checks[0].Date
		detail.LastCheckDate = &lastCheck
		if checkIntervalDays.Valid && detail.Active {
			dueDate := lastCheck.AddDate(0, 0, int(checkIntervalDays.Int32))
			detail.IsOverdue = time.Now().After(dueDate)
		}
	}

	// Fetch linked materials
	linkedMaterials, err := fetchMaterialLinks(ctx, db, id, organizationID)
	if err != nil {
		return detail, err
	}
	detail.LinkedMaterials = linkedMaterials
	detail.HasLinks = len(linkedMaterials) > 0

	return detail, nil
}

func fetchMaterialLinks(ctx context.Context, db *sql.DB, materialID int, organizationID int) ([]models.LinkedMaterial, error) {
	query := `
SELECT m.id, m.uuid, m.alt_name, mt.name as material_type_name, m.active,
       last_checks.last_check_date, mg.name as group_name,
       mt.check_interval_days, mg.id as group_id
FROM material_group_members mgm
JOIN material_groups mg ON mgm.group_id = mg.id
JOIN material m ON mgm.material_id = m.id
LEFT JOIN material_type mt ON m.material_type_id = mt.id
LEFT JOIN (
    SELECT id_material, MAX(date) as last_check_date
    FROM checks
    WHERE organization_id = $2
    GROUP BY id_material
) last_checks ON m.id = last_checks.id_material
WHERE mgm.material_id != $1 AND mg.organization_id = $2
  AND mg.id = (SELECT group_id FROM material_group_members WHERE material_id = $1 AND organization_id = $2 LIMIT 1)
ORDER BY m.uuid`

	rows, err := db.QueryContext(ctx, query, materialID, organizationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var linkedMaterials []models.LinkedMaterial
	for rows.Next() {
		var lm models.LinkedMaterial
		var altName sql.NullString
		var lastCheckDateStr sql.NullString
		var groupName sql.NullString
		var checkIntervalDays sql.NullInt32
		var materialTypeName sql.NullString

		if err := rows.Scan(&lm.ID, &lm.UUID, &altName, &materialTypeName, &lm.Active,
			&lastCheckDateStr, &groupName, &checkIntervalDays, &lm.GroupID); err != nil {
			return nil, err
		}

		if altName.Valid {
			lm.AltName = altName.String
		}
		if materialTypeName.Valid {
			lm.MaterialTypeName = materialTypeName.String
		}
		if groupName.Valid {
			lm.GroupName = &groupName.String
		}

		if lastCheckDateStr.Valid && lastCheckDateStr.String != "" {
			formats := []string{
				"2006-01-02 15:04:05.999999999-07:00",
				"2006-01-02 15:04:05-07:00",
				"2006-01-02 15:04:05.999999999",
				"2006-01-02 15:04:05",
				time.RFC3339,
			}
			for _, format := range formats {
				if parsedTime, err := time.Parse(format, lastCheckDateStr.String); err == nil {
					lm.LastCheckDate = &parsedTime
					break
				}
			}
		}

		// Calculate overdue status
		lm.IsOverdue = false
		if lm.LastCheckDate != nil && checkIntervalDays.Valid && lm.Active {
			dueDate := lm.LastCheckDate.AddDate(0, 0, int(checkIntervalDays.Int32))
			if time.Now().After(dueDate) {
				lm.IsOverdue = true
			}
		}

		linkedMaterials = append(linkedMaterials, lm)
	}

	if err := rows.Err(); err != nil {
		return nil, err
	}

	return linkedMaterials, nil
}

func parseOptionalTime(value string, fallback time.Time) (time.Time, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return fallback, nil
	}
	parsed, err := time.Parse(time.RFC3339, value)
	if err != nil {
		return time.Time{}, err
	}
	return parsed, nil
}

func parseFlexibleTimestamp(value string) (time.Time, error) {
	formats := []string{
		time.RFC3339,
		"2006-01-02 15:04:05",
		"2006-01-02 15:04",
		"2006-01-02",
	}
	trimmed := strings.TrimSpace(value)
	for _, layout := range formats {
		if t, err := time.Parse(layout, trimmed); err == nil {
			return t, nil
		}
	}
	return time.Time{}, fmt.Errorf("unsupported time format")
}

// insertCheck records an inspection. The inspector is the signed-in user of
// the request the context belongs to.
func insertCheck(ctx context.Context, tx *sql.Tx, date time.Time, result string, materialID, organizationID int) (int, error) {
	var checkedBy sql.NullInt64
	if userID, ok := ctx.Value("user_id").(int); ok {
		checkedBy = sql.NullInt64{Int64: int64(userID), Valid: true}
	}

	var id int
	err := tx.QueryRowContext(ctx,
		`INSERT INTO checks (date, result, id_material, organization_id, checked_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
		date, result, materialID, organizationID, checkedBy,
	).Scan(&id)
	return id, err
}

func isUniqueConstraint(err error) bool {
	if err == nil {
		return false
	}
	// Adjusted for PostgreSQL
	return strings.Contains(err.Error(), "unique constraint") || strings.Contains(err.Error(), "duplicate key value violates unique constraint")
}

func isPrimaryKeyViolation(err error, constraint string) bool {
	if err == nil {
		return false
	}
	return strings.Contains(err.Error(), constraint)
}

func resetSequence(ctx context.Context, tx *sql.Tx, table, column string) error {
	query := fmt.Sprintf(`SELECT setval(pg_get_serial_sequence('%s', '%s'), COALESCE((SELECT MAX(%s) FROM %s), 0) + 1, false)`, table, column, column, table)
	_, err := tx.ExecContext(ctx, query)
	return err
}

type importResult struct {
	SuccessCount int      `json:"success_count"`
	FailureCount int      `json:"failure_count"`
	Errors       []string `json:"errors"`
}

func importFromCSV(db *sql.DB, reader io.Reader, materialTypeID int, createdAt time.Time, organizationID int) (*importResult, error) {
	csvReader := csv.NewReader(reader)
	csvReader.Comma = ';'

	headers, err := csvReader.Read()
	if err != nil {
		return nil, fmt.Errorf("failed to read csv header: %w", err)
	}
	for i, h := range headers {
		headers[i] = strings.ToLower(strings.TrimSpace(h))
	}

	uuidIndex := -1
	altNameIndex := -1
	dateIndex := -1

	for i, header := range headers {
		switch header {
		case "uuid":
			uuidIndex = i
		case "alt_name":
			altNameIndex = i
		case "date":
			dateIndex = i
		}
	}

	if uuidIndex == -1 || dateIndex == -1 {
		return nil, fmt.Errorf("csv must have 'uuid' and 'date' columns")
	}

	result := &importResult{
		Errors: []string{},
	}

	tx, err := db.Begin()
	if err != nil {
		return nil, fmt.Errorf("failed to begin transaction: %w", err)
	}
	defer tx.Rollback()

	for {
		record, err := csvReader.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			result.FailureCount++
			result.Errors = append(result.Errors, fmt.Sprintf("error reading csv row: %v", err))
			continue
		}

		uuid := strings.TrimSpace(record[uuidIndex])
		altName := ""
		if altNameIndex != -1 && altNameIndex < len(record) {
			altName = strings.TrimSpace(record[altNameIndex])
		}
		checkDateStr := strings.TrimSpace(record[dateIndex])

		checkDate, err := time.Parse("02.01.2006", checkDateStr)
		if err != nil {
			result.FailureCount++
			result.Errors = append(result.Errors, fmt.Sprintf("invalid date format for uuid %s: %s", uuid, checkDateStr))
			continue
		}

		var existingID int
		err = tx.QueryRow("SELECT id FROM material WHERE uuid = $1 AND organization_id = $2", uuid, organizationID).Scan(&existingID)
		if err != nil && err != sql.ErrNoRows {
			result.FailureCount++
			result.Errors = append(result.Errors, fmt.Sprintf("db error checking uuid %s: %v", uuid, err))
			continue
		}
		if existingID > 0 {
			result.FailureCount++
			result.Errors = append(result.Errors, fmt.Sprintf("material with uuid %s already exists", uuid))
			continue
		}

		var materialID int64
		err = tx.QueryRow(`INSERT INTO material (uuid, alt_name, material_type_id, created_at, active, info, production_date, organization_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
			uuid, altName, materialTypeID, createdAt, true, "", "", organizationID).Scan(&materialID)
		if err != nil {
			result.FailureCount++
			result.Errors = append(result.Errors, fmt.Sprintf("failed to insert material with uuid %s: %v", uuid, err))
			continue
		}

		_, err = tx.Exec("INSERT INTO checks (date, result, id_material, organization_id) VALUES ($1, $2, $3, $4)", checkDate, "Passed", materialID, organizationID)
		if err != nil {
			result.FailureCount++
			result.Errors = append(result.Errors, fmt.Sprintf("failed to insert check for uuid %s: %v", uuid, err))
			continue
		}

		result.SuccessCount++
	}

	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("failed to commit transaction: %w", err)
	}

	return result, nil
}

type statistic struct {
	MaterialType   string `json:"material_type"`
	PassedCount    int    `json:"passed_count"`
	DiscardedCount int    `json:"discarded_count"`
}

type detailedCheck struct {
	MaterialType string    `json:"material_type"`
	UUID         string    `json:"uuid"`
	CheckDate    time.Time `json:"check_date"`
	CheckResult  string    `json:"check_result"`
}

func getStatistics(db *sql.DB, startDate, endDate time.Time, organizationID int) ([]statistic, error) {
	query := `
        SELECT 
            mt.name AS material_type,
            SUM(CASE WHEN latest_checks.result = 'Passed' THEN 1 ELSE 0 END) AS passed_count,
            SUM(CASE WHEN latest_checks.result = 'Discarded' THEN 1 ELSE 0 END) AS discarded_count
        FROM (
            SELECT DISTINCT ON (c.id_material)
                c.id_material,
                c.result,
                c.date
            FROM checks c
            WHERE c.date BETWEEN $1 AND $2 AND c.organization_id = $3
            ORDER BY c.id_material, c.date DESC
        ) latest_checks
        JOIN material m ON latest_checks.id_material = m.id
        JOIN material_type mt ON m.material_type_id = mt.id
        WHERE m.organization_id = $4 AND mt.organization_id = $5
        GROUP BY mt.name
        ORDER BY mt.name
    `
	rows, err := db.Query(query, startDate, endDate, organizationID, organizationID, organizationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var stats []statistic
	for rows.Next() {
		var s statistic
		if err := rows.Scan(&s.MaterialType, &s.PassedCount, &s.DiscardedCount); err != nil {
			return nil, err
		}
		stats = append(stats, s)
	}
	return stats, nil
}

func getDetailedChecks(db *sql.DB, startDate, endDate time.Time, organizationID int) ([]detailedCheck, error) {
	query := `
        SELECT 
            mt.name AS material_type,
            m.uuid AS material_uuid,
            latest_checks.date AS check_date,
            latest_checks.result AS check_result
        FROM (
            SELECT DISTINCT ON (c.id_material)
                c.id_material,
                c.date,
                c.result
            FROM checks c
            WHERE c.date BETWEEN $1 AND $2 AND c.organization_id = $3
            ORDER BY c.id_material, c.date DESC
        ) latest_checks
        JOIN material m ON latest_checks.id_material = m.id
        JOIN material_type mt ON m.material_type_id = mt.id
        WHERE m.organization_id = $4 AND mt.organization_id = $5
        ORDER BY latest_checks.date
    `
	rows, err := db.Query(query, startDate, endDate, organizationID, organizationID, organizationID)
	if err != nil {
		return nil, fmt.Errorf("querying detailed checks failed: %w", err)
	}
	defer rows.Close()

	var checks []detailedCheck
	for rows.Next() {
		var check detailedCheck
		var checkDate sql.NullTime
		if err := rows.Scan(&check.MaterialType, &check.UUID, &checkDate, &check.CheckResult); err != nil {
			return nil, fmt.Errorf("scanning detailed check row failed: %w", err)
		}
		if checkDate.Valid {
			check.CheckDate = checkDate.Time
		}
		checks = append(checks, check)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating over detailed checks: %w", err)
	}

	return checks, nil
}

func generatePDFBytes(db *sql.DB, startDate, endDate time.Time, title string, organizationID int) ([]byte, error) {
	query := `
    SELECT m.uuid, m.alt_name, mt.name AS material_type, c.date as last_check_date, c.result as last_check_result
    FROM material m
    JOIN material_type mt ON m.material_type_id = mt.id
    JOIN checks c ON c.id_material = m.id
    WHERE c.date BETWEEN $1 AND $2 AND m.organization_id = $3 AND mt.organization_id = $4 AND c.organization_id = $5
      AND c.date = (
          SELECT MAX(c2.date)
          FROM checks c2
          WHERE c2.id_material = m.id AND c2.organization_id = $6
            AND c2.date BETWEEN $7 AND $8
      )
    ORDER BY c.result DESC, mt.name, m.uuid, m.alt_name
    `
	rows, err := db.Query(query, startDate, endDate, organizationID, organizationID, organizationID, organizationID, startDate, endDate)
	if err != nil {
		return nil, fmt.Errorf("querying checks for PDF export failed: %w", err)
	}
	defer rows.Close()

	var data [][]string
	for rows.Next() {
		var uuid, altName, materialType, result string
		var checkDate sql.NullTime
		if err := rows.Scan(&uuid, &altName, &materialType, &checkDate, &result); err != nil {
			return nil, fmt.Errorf("scanning row for PDF export failed: %w", err)
		}

		formattedDate := ""
		if checkDate.Valid {
			formattedDate = checkDate.Time.Format("02.01.2006 15:04")
		}

		if result == "Passed" {
			result = "Bestanden"
		} else if result == "Discarded" {
			result = "Durchgefallen"
		}

		if len(uuid) > 30 {
			uuid = uuid[:30]
		}
		if len(altName) > 14 {
			altName = ""
		}

		data = append(data, []string{uuid, altName, materialType, formattedDate, result})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating over rows for PDF export: %w", err)
	}

	if len(data) == 0 {
		return nil, nil
	}

	// Resolve logo path if available
	logoPath := ""
	candidateLogos := []string{
		"/app/frontend/media/logo-transparent.png",
		"./frontend/media/logo-transparent.png",
		"frontend/media/logo-transparent.png",
		"./media/logo-transparent.png",
		"/app/frontend/media/logo-192.png",
		"./frontend/media/logo-192.png",
		"frontend/media/logo-192.png",
	}
	for _, p := range candidateLogos {
		if _, err := os.Stat(p); err == nil {
			logoPath = p
			break
		}
	}

	// Create PDF
	pdf := gofpdf.New("P", "mm", "A4", "")
	tr := pdf.UnicodeTranslatorFromDescriptor("cp1252")
	pdf.SetHeaderFunc(func() {
		// Optional logo on the left
		if logoPath != "" {
			opts := gofpdf.ImageOptions{ImageType: "PNG", ReadDpi: true}
			pdf.ImageOptions(logoPath, 15, 8, 16, 0, false, opts, 0, "")
		}
		pdf.SetY(10)
		pdf.SetFont("Arial", "B", 16)
		pdf.CellFormat(0, 10, tr(title), "", 0, "C", false, 0, "")
		pdf.Ln(12)
	})
	pdf.SetFooterFunc(func() {
		pdf.SetY(-15)
		pdf.SetFont("Arial", "I", 8)
		pdf.CellFormat(0, 10, tr(fmt.Sprintf("Seite %d/{nb}", pdf.PageNo())), "", 0, "C", false, 0, "")
	})
	pdf.AliasNbPages("")
	pdf.AddPage()
	pdf.SetY(40)
	pdf.SetAutoPageBreak(true, 15)

	// Table setup
	tableFontSize := 8.0
	pdf.SetFont("Arial", "", tableFontSize)
	rowHeight := 6.0

	headers := []string{"UUID", "Alter Name", "Material Variante", "Zeitpunkt der Kontrolle", "Ergebnis"}

	// Calculate column widths
	colWidths := []float64{}
	extraMargin := 2.0
	for i, header := range headers {
		maxWidth := pdf.GetStringWidth(header) + extraMargin
		for _, row := range data {
			cellWidth := pdf.GetStringWidth(row[i]) + extraMargin
			if cellWidth > maxWidth {
				maxWidth = cellWidth
			}
		}
		if headers[i] == "Material Variante" && maxWidth > 50 {
			maxWidth = 50
		}
		colWidths = append(colWidths, maxWidth)
	}

	tableWidth := 0.0
	for _, w := range colWidths {
		tableWidth += w
	}
	tableX := (210 - tableWidth) / 2 // Center on A4 width (210mm)

	// Header function for table
	printTableHeader := func() {
		pdf.SetY(40)
		pdf.SetFont("Arial", "B", tableFontSize)
		pdf.SetX(tableX)
		for i, header := range headers {
			pdf.CellFormat(colWidths[i], rowHeight, tr(header), "1", 0, "C", false, 0, "")
		}
		pdf.Ln(rowHeight)
		pdf.SetFont("Arial", "", tableFontSize)
	}

	printTableHeader()

	// Print data rows
	for _, row := range data {
		pdf.SetX(tableX)
		for i, datum := range row {
			pdf.CellFormat(colWidths[i], rowHeight, tr(datum), "1", 0, "", false, 0, "")
		}
		pdf.Ln(rowHeight)
		if pdf.GetY() > (297 - 40) { // A4 height is 297mm
			pdf.AddPage()
			printTableHeader()
		}
	}

	// Add signature section
	pdf.Ln(30)

	// Check if we need a new page for signature section
	sigGap := 30.0
	sigLineHeight := 6.0
	sigTextHeight := 3.0
	requiredHeight := sigGap + sigLineHeight + sigTextHeight

	if pdf.GetY()+requiredHeight > 282 { // 297 - 15 (footer margin)
		pdf.AddPage()
		pdf.Ln(30)
	} else {
		pdf.Ln(sigGap)
	}

	// Draw three signature boxes
	gap := 5.0
	leftMargin, _, rightMargin, _ := pdf.GetMargins()
	pageWidth := 210.0 - leftMargin - rightMargin
	sigWidth := (pageWidth - 2*gap) / 3.0
	sigX := leftMargin
	currentY := pdf.GetY()
	labels := []string{tr("Materialprüfer/in"), tr("Ort, Datum"), tr("Unterschrift")}

	for i := 0; i < 3; i++ {
		x := sigX + float64(i)*(sigWidth+gap)
		pdf.SetXY(x, currentY)
		pdf.CellFormat(sigWidth, sigLineHeight, "", "T", 0, "C", false, 0, "")
		pdf.SetXY(x, currentY+sigLineHeight)
		pdf.CellFormat(sigWidth, sigTextHeight, labels[i], "", 0, "C", false, 0, "")
	}

	// Return PDF as bytes using temp file
	tempFile, err := os.CreateTemp("", "export-*.pdf")
	if err != nil {
		return nil, fmt.Errorf("failed to create temp file: %w", err)
	}
	tempFileName := tempFile.Name()
	tempFile.Close()
	defer os.Remove(tempFileName)

	err = pdf.OutputFileAndClose(tempFileName)
	if err != nil {
		return nil, fmt.Errorf("failed to create PDF: %w", err)
	}

	buf, err := os.ReadFile(tempFileName)
	if err != nil {
		return nil, fmt.Errorf("failed to read PDF: %w", err)
	}

	return buf, nil
}

// Material Links API Endpoints

func GetMaterialLinks(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		materialID, err := strconv.Atoi(chi.URLParam(r, "id"))
		if err != nil {
			http.Error(w, "invalid material id", http.StatusBadRequest)
			return
		}

		links, err := fetchMaterialLinks(r.Context(), db, materialID, organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(links)
	}
}

// Material Groups API Endpoints

func GetMaterialGroups(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}

		query := `SELECT id, name, created_at, organization_id FROM material_groups WHERE organization_id = $1 ORDER BY name`
		rows, err := db.QueryContext(r.Context(), query, organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer rows.Close()

		var groups []models.MaterialGroup
		for rows.Next() {
			var group models.MaterialGroup
			if err := rows.Scan(&group.ID, &group.Name, &group.CreatedAt, &group.OrganizationID); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			groups = append(groups, group)
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(groups)
	}
}

func CreateMaterialGroup(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}

		var req validation.CreateMaterialGroupRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		var groupID int
		err := db.QueryRowContext(r.Context(),
			`INSERT INTO material_groups (name, organization_id) VALUES ($1, $2) RETURNING id`,
			req.Name, organizationID).Scan(&groupID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		group := models.MaterialGroup{
			ID:             groupID,
			Name:           req.Name,
			OrganizationID: organizationID,
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(group)
	}
}

func DeleteMaterialGroup(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		groupID, err := strconv.Atoi(chi.URLParam(r, "group_id"))
		if err != nil {
			http.Error(w, "invalid group id", http.StatusBadRequest)
			return
		}

		// Delete group (cascade will remove all memberships)
		result, err := db.ExecContext(r.Context(),
			`DELETE FROM material_groups WHERE id = $1 AND organization_id = $2`,
			groupID, organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		rowsAffected, err := result.RowsAffected()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if rowsAffected == 0 {
			http.Error(w, "group not found", http.StatusNotFound)
			return
		}

		w.WriteHeader(http.StatusOK)
	}
}

func AddMaterialToGroup(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		materialID, err := strconv.Atoi(chi.URLParam(r, "id"))
		if err != nil {
			http.Error(w, "invalid material id", http.StatusBadRequest)
			return
		}

		var req validation.AddMaterialToGroupRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		// Check if material exists and belongs to organization
		var exists bool
		err = db.QueryRowContext(r.Context(),
			`SELECT EXISTS(SELECT 1 FROM material WHERE id = $1 AND organization_id = $2)`,
			materialID, organizationID).Scan(&exists)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if !exists {
			http.Error(w, "material not found", http.StatusNotFound)
			return
		}

		// Check if group exists and belongs to organization
		err = db.QueryRowContext(r.Context(),
			`SELECT EXISTS(SELECT 1 FROM material_groups WHERE id = $1 AND organization_id = $2)`,
			req.GroupID, organizationID).Scan(&exists)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if !exists {
			http.Error(w, "group not found", http.StatusNotFound)
			return
		}

		// Check if material is already in this specific group
		var alreadyInGroup bool
		err = db.QueryRowContext(r.Context(),
			`SELECT EXISTS(SELECT 1 FROM material_group_members WHERE material_id = $1 AND group_id = $2 AND organization_id = $3)`,
			materialID, req.GroupID, organizationID).Scan(&alreadyInGroup)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if alreadyInGroup {
			http.Error(w, "material is already in this group", http.StatusConflict)
			return
		}

		// Add material to group
		var memberID int
		err = db.QueryRowContext(r.Context(),
			`INSERT INTO material_group_members (material_id, group_id, organization_id) VALUES ($1, $2, $3) RETURNING id`,
			materialID, req.GroupID, organizationID).Scan(&memberID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		member := models.MaterialGroupMember{
			ID:             memberID,
			MaterialID:     materialID,
			GroupID:        req.GroupID,
			OrganizationID: organizationID,
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(member)
	}
}

func RemoveMaterialFromGroup(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		materialID, err := strconv.Atoi(chi.URLParam(r, "id"))
		if err != nil {
			http.Error(w, "invalid material id", http.StatusBadRequest)
			return
		}
		groupID, err := strconv.Atoi(chi.URLParam(r, "group_id"))
		if err != nil {
			http.Error(w, "invalid group id", http.StatusBadRequest)
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		// Remove material from group
		result, err := tx.ExecContext(r.Context(),
			`DELETE FROM material_group_members WHERE material_id = $1 AND group_id = $2 AND organization_id = $3`,
			materialID, groupID, organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		rowsAffected, err := result.RowsAffected()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		if rowsAffected == 0 {
			http.Error(w, "material not found in group", http.StatusNotFound)
			return
		}

		// Check remaining members count
		var count int
		err = tx.QueryRowContext(r.Context(),
			`SELECT COUNT(*) FROM material_group_members WHERE group_id = $1 AND organization_id = $2`,
			groupID, organizationID).Scan(&count)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		// If less than 2 members remain, the group is no longer valid (groups need at least 2 items)
		// We delete the group, which will cascade delete the remaining members from the group
		// effectively ungrouping them.
		if count < 2 {
			_, err = tx.ExecContext(r.Context(),
				`DELETE FROM material_groups WHERE id = $1 AND organization_id = $2`,
				groupID, organizationID)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
		}

		if err := tx.Commit(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.WriteHeader(http.StatusOK)
	}
}

func MergeMaterialGroups(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}

		var req validation.MergeMaterialGroupsRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		if req.SourceGroupID == req.TargetGroupID {
			http.Error(w, "source and target groups must be different", http.StatusBadRequest)
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer tx.Rollback()

		// Verify both groups exist and belong to organization
		var exists bool
		err = tx.QueryRowContext(r.Context(), `SELECT EXISTS(SELECT 1 FROM material_groups WHERE id = $1 AND organization_id = $2)`, req.SourceGroupID, organizationID).Scan(&exists)
		if err != nil || !exists {
			http.Error(w, "source group not found", http.StatusNotFound)
			return
		}
		err = tx.QueryRowContext(r.Context(), `SELECT EXISTS(SELECT 1 FROM material_groups WHERE id = $1 AND organization_id = $2)`, req.TargetGroupID, organizationID).Scan(&exists)
		if err != nil || !exists {
			http.Error(w, "target group not found", http.StatusNotFound)
			return
		}

		// Move all members from source group to target group
		// We use ON CONFLICT DO NOTHING to handle cases where a material might theoretically already be in the target group (though unlikely given usage)
		// SQLite/Postgres syntax difference check: simpler approach is update and ignore errors or doing it manually if constraints bite.
		// Since we have a unique constraint (material_id, group_id, organization_id), an UPDATE might fail if the material is somehow in both.
		// Logic:
		// 1. Get all material IDs from source group
		// 2. For each, try to add to target group. if already there, just remove from source.
		// 3. Delete source group.

		// However, typical usage for merge is disjoint sets.
		// Let's try a direct update first. Unique constraint violation will occur if a material is in both groups.
		// Assuming disjoint sets for now as per user flow.

		// Update membership: change group_id from Source to Target
		_, err = tx.ExecContext(r.Context(),
			`UPDATE material_group_members SET group_id = $1 WHERE group_id = $2 AND organization_id = $3`,
			req.TargetGroupID, req.SourceGroupID, organizationID)

		if err != nil {
			if isUniqueConstraint(err) {
				// Fallback: If update fails due to constraint, it means some materials are already in target group.
				// We can just delete them from source group then? No, we should ensure they are in target.
				// Since they are already in target (causing conflict), we can sadly just delete the source membership rows that conflict.
				// But SQL UPDATE doesn't easily let us "skip on conflict".

				// Alternative strategy:
				// 1. Insert members into target group from source group, ignoring conflicts
				// 2. Delete source group (cascading deletes source members)

				// Let's rollback and retry logic if we could, but we are inside function.
				// Actually cleaner Logic:
				// Delete from source group any members that are ALREADY in target group.
				_, err = tx.ExecContext(r.Context(), `
					DELETE FROM material_group_members 
					WHERE group_id = $1 AND organization_id = $2 
					AND material_id IN (
						SELECT material_id FROM material_group_members 
						WHERE group_id = $3 AND organization_id = $2
					)`, req.SourceGroupID, organizationID, req.TargetGroupID)
				if err != nil {
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return
				}

				// Now update the rest
				_, err = tx.ExecContext(r.Context(),
					`UPDATE material_group_members SET group_id = $1 WHERE group_id = $2 AND organization_id = $3`,
					req.TargetGroupID, req.SourceGroupID, organizationID)
				if err != nil {
					http.Error(w, err.Error(), http.StatusInternalServerError)
					return
				}
			} else {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
		}

		// Delete source group
		_, err = tx.ExecContext(r.Context(), `DELETE FROM material_groups WHERE id = $1 AND organization_id = $2`, req.SourceGroupID, organizationID)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		if err := tx.Commit(); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		w.WriteHeader(http.StatusOK)
	}
}
