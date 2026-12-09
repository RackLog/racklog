package handlers

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/productcode"
	"github.com/RackLog/racklog/backend/validation"
	"io"
	"log"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jung-kurt/gofpdf"
	"github.com/lib/pq"
)

// searchSeparators are dropped from both sides of a search, with all
// whitespace: "AB-12", "ab 12" and "04:A2" are found as "ab12" and "04a2".
// The offline search of the web app (web/src/searchText.ts) follows the same rule.
const searchSeparators = "-_.:/"

// The most words of one search that are looked for; more only cost time.
const maxSearchWords = 8

// searchWords splits a search text at whitespace and drops the separators
// from each word. Words that are only separators are left out.
func searchWords(text string) []string {
	words := make([]string, 0)
	for _, field := range strings.Fields(text) {
		word := strings.Map(func(r rune) rune {
			if strings.ContainsRune(searchSeparators, r) {
				return -1
			}
			return r
		}, field)
		if word == "" {
			continue
		}
		words = append(words, word)
		if len(words) == maxSearchWords {
			break
		}
	}
	return words
}

// searchTextSQL is the column in lower case without whitespace and separators.
func searchTextSQL(column string) string {
	return fmt.Sprintf(`regexp_replace(LOWER(COALESCE(%s, '')), '[\s_.:/-]+', '', 'g')`, column)
}

// codeMatchSQL is the condition that the gear "m" is the piece a scanned
// code names: the code is its tag ID, or no piece has that tag and "m" is
// the only one whose serial number is one of codeSerials. Case is ignored.
// code and serials are the numbers of the parameters that hold the code,
// trimmed, and codeSerials of it.
func codeMatchSQL(code, serials int) string {
	return fmt.Sprintf(`(LOWER(m.tag_id) = LOWER($%[1]d) OR (
	m.serial_number <> '' AND LOWER(m.serial_number) IN (SELECT LOWER(c) FROM unnest($%[2]d::text[]) c)
	AND NOT EXISTS (SELECT 1 FROM material t WHERE t.organization_id = m.organization_id AND LOWER(t.tag_id) = LOWER($%[1]d))
	AND NOT EXISTS (SELECT 1 FROM material s WHERE s.organization_id = m.organization_id AND s.id <> m.id
		AND s.serial_number <> '' AND LOWER(s.serial_number) IN (SELECT LOWER(c) FROM unnest($%[2]d::text[]) c))))`, code, serials)
}

// codeSerials are the serial numbers a scanned code may stand for: the code
// itself and, for a manufacturer's code, the serial number in it (package
// productcode), e.g. "123456-001" of "//A-041++123456-001++10/2020++…".
func codeSerials(code string) interface{} {
	list := []string{code}
	if serial := productcode.Serial(code); serial != "" && !strings.EqualFold(serial, code) {
		list = append(list, serial)
	}
	return pq.Array(list)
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

		// tag_id is a scanned code: it finds the piece with this tag, or else
		// the one piece with this serial number or the one in the code.
		if tagID := strings.TrimSpace(queryParams.Get("tag_id")); tagID != "" {
			conditions = append(conditions, codeMatchSQL(argCount, argCount+1))
			args = append(args, tagID, codeSerials(tagID))
			argCount += 2
		}

		if altName := strings.TrimSpace(queryParams.Get("alt_name")); altName != "" {
			conditions = append(conditions, fmt.Sprintf("LOWER(COALESCE(m.alt_name, '')) LIKE $%d", argCount))
			args = append(args, "%"+strings.ToLower(altName)+"%")
			argCount++
		}

		// Every word has to occur in the tag ID, the name or the serial
		// number, in any order and whatever the case or the separators:
		// "seil12" finds "Seil 12".
		var wordConditions []string
		for _, word := range searchWords(queryParams.Get("q")) {
			wordConditions = append(wordConditions, fmt.Sprintf("(strpos(%[1]s, LOWER($%[4]d)) > 0 OR strpos(%[2]s, LOWER($%[4]d)) > 0 OR strpos(%[3]s, LOWER($%[4]d)) > 0)",
				searchTextSQL("m.tag_id"), searchTextSQL("m.alt_name"), searchTextSQL("m.serial_number"), argCount))
			args = append(args, word)
			argCount++
		}
		if len(wordConditions) > 0 {
			match := strings.Join(wordConditions, " AND ")
			// A manufacturer's code also finds the piece with the serial number in it.
			if serial := productcode.Serial(strings.TrimSpace(queryParams.Get("q"))); serial != "" {
				match = fmt.Sprintf("%s OR (m.serial_number <> '' AND LOWER(m.serial_number) = LOWER($%d))", match, argCount)
				args = append(args, serial)
				argCount++
			}
			conditions = append(conditions, "("+match+")")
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

		// "none" finds the gear in no collection.
		if col := strings.TrimSpace(queryParams.Get("collection")); col != "" {
			if col == "none" {
				conditions = append(conditions, "m.collection_id IS NULL")
			} else {
				collectionID, err := strconv.Atoi(col)
				if err != nil {
					http.Error(w, "invalid collection", http.StatusBadRequest)
					return
				}
				conditions = append(conditions, fmt.Sprintf("m.collection_id = $%d", argCount))
				args = append(args, collectionID)
				argCount++
			}
		}

		if overdueParam := strings.TrimSpace(queryParams.Get("overdue")); overdueParam != "" {
			overdue, err := strconv.ParseBool(overdueParam)
			if err != nil {
				http.Error(w, "invalid overdue value", http.StatusBadRequest)
				return
			}
			if overdue {
				conditions = append(conditions, overdueSQL)
			}
		}

		if dueParam := strings.TrimSpace(queryParams.Get("due_within_days")); dueParam != "" {
			days, err := strconv.Atoi(dueParam)
			if err != nil || days < 1 || days > 365 {
				http.Error(w, "due_within_days must be a number from 1 to 365", http.StatusBadRequest)
				return
			}
			conditions = append(conditions, dueWithinSQL(argCount))
			args = append(args, days)
			argCount++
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
SELECT m.id, m.uuid, COALESCE(m.tag_id, ''), m.serial_number, m.alt_name, m.material_type_id, m.created_at, m.active, mt.name,
       last_checks.last_check_date,
       m.info, m.production_date, COALESCE(to_char(m.first_use_date, 'YYYY-MM-DD'), ''), mt.check_interval_days,
       EXISTS(
           SELECT 1 FROM material_group_members mgm2
           WHERE mgm2.material_id = m.id AND mgm2.organization_id = m.organization_id
       ) as has_links,
       MIN(mgm.group_id) as group_id,
       m.collection_id, COALESCE(col.name, '')
FROM material m
LEFT JOIN material_type mt ON m.material_type_id = mt.id
LEFT JOIN collections col ON col.id = m.collection_id AND col.organization_id = m.organization_id
LEFT JOIN material_group_members mgm ON m.id = mgm.material_id AND mgm.organization_id = m.organization_id
` + lastChecksJoin("")
		if len(conditions) > 0 {
			query += " WHERE " + strings.Join(conditions, " AND ")
		}
		query += fmt.Sprintf(`
GROUP BY m.id, m.uuid, m.tag_id, m.serial_number, m.alt_name, m.material_type_id, m.created_at, m.active, mt.name, last_checks.last_check_date, m.info, m.production_date, m.first_use_date, mt.check_interval_days, m.collection_id, col.name
ORDER BY m.created_at DESC LIMIT $%d OFFSET $%d`, argCount, argCount+1)

		args = append(args, limit, offset)

		rows, err := db.QueryContext(r.Context(), query, args...)
		if err != nil {
			serverError(w, r, err)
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
			var collectionID sql.NullInt32
			if err := rows.Scan(&summary.ID, &summary.UUID, &summary.TagID, &summary.SerialNumber, &altName, &summary.MaterialTypeID, &createdAt, &summary.Active, &summary.MaterialTypeName, &lastCheckDateStr, &info, &productionDate, &summary.FirstUseDate, &checkIntervalDays, &summary.HasLinks, &groupID, &collectionID, &summary.CollectionName); err != nil {
				serverError(w, r, err)
				return
			}
			if collectionID.Valid {
				id := int(collectionID.Int32)
				summary.CollectionID = &id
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
			// Calculate overdue status; same rule as overdueSQL in stats.go.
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
			serverError(w, r, err)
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
			serverError(w, r, err)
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

		req.SerialNumber = strings.TrimSpace(req.SerialNumber)
		if len(req.SerialNumber) > 100 {
			http.Error(w, "serial_number must be at most 100 characters", http.StatusBadRequest)
			return
		}
		firstUse, ok := firstUseArg(req.FirstUseDate)
		if !ok {
			http.Error(w, `first_use_date must be a day "2006-01-02"`, http.StatusBadRequest)
			return
		}
		if !requireMaterialType(w, r, db, req.MaterialTypeID, organizationID) {
			return
		}
		if req.CollectionID < 0 {
			http.Error(w, "invalid collection_id", http.StatusBadRequest)
			return
		}
		if !requireCollection(w, r, db, req.CollectionID, organizationID) {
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
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		var materialID int
		err = tx.QueryRowContext(r.Context(),
			`INSERT INTO material (tag_id, alt_name, material_type_id, created_at, active, info, production_date, organization_id, collection_id, serial_number, first_use_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
			nullableTag(req.TagID), req.AltName, req.MaterialTypeID, time.Now(), true, req.Info, req.ProductionDate, organizationID, nullableCollection(req.CollectionID), req.SerialNumber, firstUse,
		).Scan(&materialID)
		if err != nil {
			if isUniqueConstraint(err) {
				http.Error(w, "material with this tag_id already exists", http.StatusConflict)
				return
			}
			serverError(w, r, err)
			return
		}

		_, err = insertCheck(r.Context(), tx, initialDate, initialResult, materialID, organizationID, "", "", false)
		if err != nil {
			log.Printf("CreateMaterial: failed to insert initial check: %v", err)
			serverError(w, r, err)
			return
		}

		if initialResult == "Discarded" {
			_, err = tx.ExecContext(r.Context(), `UPDATE material SET active = $1 WHERE id = $2`, false, materialID)
			if err != nil {
				serverError(w, r, err)
				return
			}
		}

		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}

		detail, err := fetchMaterialDetail(r.Context(), db, materialID)
		if err != nil {
			serverError(w, r, err)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(detail)
	}
}

// firstUseArg is a first use date of a request as a query argument: nil for
// an empty one. It reports false for one that is not a day "2006-01-02"
// from the year 1900 on.
func firstUseArg(text string) (any, bool) {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil, true
	}
	day, err := time.Parse("2006-01-02", text)
	if err != nil || day.Year() < 1900 {
		return nil, false
	}
	return text, true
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

		if req.TagID != nil {
			if n := len(strings.TrimSpace(*req.TagID)); n > 0 && n < 5 {
				http.Error(w, "tag_id must be at least 5 characters", http.StatusBadRequest)
				return
			}
		}
		if !requireMaterialType(w, r, db, req.MaterialTypeID, organizationID) {
			return
		}
		if req.CollectionID != nil && !requireCollection(w, r, db, *req.CollectionID, organizationID) {
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		query := "UPDATE material SET alt_name = $1, material_type_id = $2, info = $3, production_date = $4 WHERE id = $5 AND organization_id = $6"
		args := []interface{}{req.AltName, req.MaterialTypeID, req.Info, req.ProductionDate, id, organizationID}

		// A tag ID in the request swaps the tag, an empty one removes it.
		if req.TagID != nil {
			query = "UPDATE material SET tag_id = $1, alt_name = $2, material_type_id = $3, info = $4, production_date = $5 WHERE id = $6 AND organization_id = $7"
			args = []interface{}{nullableTag(*req.TagID), req.AltName, req.MaterialTypeID, req.Info, req.ProductionDate, id, organizationID}
		}
		// An absent collection_id leaves the collection alone.
		if req.CollectionID != nil {
			query = strings.Replace(query, " WHERE id", fmt.Sprintf(", collection_id = $%d WHERE id", len(args)+1), 1)
			args = append(args, nullableCollection(*req.CollectionID))
		}
		// Likewise an absent serial_number.
		if req.SerialNumber != nil {
			query = strings.Replace(query, " WHERE id", fmt.Sprintf(", serial_number = $%d WHERE id", len(args)+1), 1)
			args = append(args, strings.TrimSpace(*req.SerialNumber))
		}
		// And an absent first_use_date.
		if req.FirstUseDate != nil {
			firstUse, ok := firstUseArg(*req.FirstUseDate)
			if !ok {
				http.Error(w, `first_use_date must be a day "2006-01-02"`, http.StatusBadRequest)
				return
			}
			query = strings.Replace(query, " WHERE id", fmt.Sprintf(", first_use_date = $%d WHERE id", len(args)+1), 1)
			args = append(args, firstUse)
		}

		res, err := tx.ExecContext(r.Context(), query, args...)
		if err != nil {
			if isUniqueConstraint(err) {
				http.Error(w, "material with this tag_id already exists", http.StatusConflict)
				return
			}
			serverError(w, r, err)
			return
		}

		affected, err := res.RowsAffected()
		if err != nil {
			serverError(w, r, err)
			return
		}
		if affected == 0 {
			http.Error(w, "material not found", http.StatusNotFound)
			return
		}

		// A new tag counts as an inspection of the gear.
		if req.TagID != nil && strings.TrimSpace(*req.TagID) != "" {
			_, err = insertCheck(r.Context(), tx, time.Now().UTC(), "Passed", id, organizationID, "", "", false)
			if err != nil {
				log.Printf("UpdateMaterial: failed to insert check after tag swap: %v", err)
				// Don't fail the entire operation for check insertion failure
			}
		}

		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}

		detail, err := fetchMaterialDetail(r.Context(), db, id)
		if err != nil {
			serverError(w, r, err)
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
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		// Check if material is in a group to clean up later
		var groupID int
		err = tx.QueryRowContext(r.Context(), `SELECT group_id FROM material_group_members WHERE material_id = $1 AND organization_id = $2`, id, organizationID).Scan(&groupID)
		if err != nil && err != sql.ErrNoRows {
			serverError(w, r, err)
			return
		}

		if _, err := tx.ExecContext(r.Context(), `DELETE FROM checks WHERE id_material = $1 AND organization_id = $2`, id, organizationID); err != nil {
			serverError(w, r, err)
			return
		}

		// Remove from any groups (explicitly, though cascade might handle it, we need to be sure for logic below)
		if _, err := tx.ExecContext(r.Context(), `DELETE FROM material_group_members WHERE material_id = $1 AND organization_id = $2`, id, organizationID); err != nil {
			serverError(w, r, err)
			return
		}

		res, err := tx.ExecContext(r.Context(), `DELETE FROM material WHERE id = $1 AND organization_id = $2`, id, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}

		affected, err := res.RowsAffected()
		if err != nil {
			serverError(w, r, err)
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
				serverError(w, r, err)
				return
			}
			if count < 2 {
				_, err = tx.ExecContext(r.Context(), `DELETE FROM material_groups WHERE id = $1 AND organization_id = $2`, groupID, organizationID)
				if err != nil {
					serverError(w, r, err)
					return
				}
			}
		}

		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "deleted"})
	}
}

var uuidPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// maxCheckNote is the longest note of an inspection, in characters.
const maxCheckNote = 1000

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
		note := strings.TrimSpace(req.Note)
		if utf8.RuneCountInString(note) > maxCheckNote {
			http.Error(w, "note is too long", http.StatusBadRequest)
			return
		}
		if len(req.PartNames) > 0 && len(req.PartNames) != len(req.Parts) {
			http.Error(w, "part_names must name each of parts", http.StatusBadRequest)
			return
		}
		partDates, ok := productionDatesOfParts(req.Parts, req.PartProductionDates)
		if !ok {
			http.Error(w, `part_production_dates must give each of parts a month "2006-01" or ""`, http.StatusBadRequest)
			return
		}
		partIDs, partNames := uniquePartRefs(req.Parts, req.PartNames)
		if len(partIDs) > 0 && !req.Repair {
			http.Error(w, "parts are only replaced in a repair", http.StatusBadRequest)
			return
		}
		if len(partIDs) > maxTypeParts {
			http.Error(w, "too many parts", http.StatusBadRequest)
			return
		}
		if req.Repair && (checkResult != "Passed" || (note == "" && len(partIDs) == 0)) {
			http.Error(w, "a repair is a passed inspection with a note or a replaced part", http.StatusBadRequest)
			return
		}

		checkDate := checkTime(r.Context(), time.Now().UTC(), req.Date, req.SentAt, false)

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		var exists bool
		err = tx.QueryRowContext(r.Context(), `SELECT EXISTS(SELECT 1 FROM material WHERE id = $1 AND organization_id = $2)`, id, organizationID).Scan(&exists)
		if err != nil {
			serverError(w, r, err)
			return
		}
		if !exists {
			http.Error(w, "material not found", http.StatusNotFound)
			return
		}

		clientID := strings.ToLower(strings.TrimSpace(req.ClientID))
		if clientID != "" {
			if !uuidPattern.MatchString(clientID) {
				http.Error(w, "invalid client_id", http.StatusBadRequest)
				return
			}
			// The same inspection sent again, e.g. after the answer to the
			// first attempt was lost on a bad connection.
			var existing int
			err = tx.QueryRowContext(r.Context(), `SELECT id FROM checks WHERE organization_id = $1 AND client_id = $2`, organizationID, clientID).Scan(&existing)
			if err == nil {
				w.Header().Set("Content-Type", "application/json")
				json.NewEncoder(w).Encode(map[string]int{"id": existing})
				return
			}
			if err != sql.ErrNoRows {
				serverError(w, r, err)
				return
			}
		}

		known, err := partsOfMaterialTx(r.Context(), tx, id, organizationID, partIDs)
		if err != nil {
			serverError(w, r, err)
			return
		}
		parts, ok := withPartsByName(known, partIDs, partNames, partDates)
		if !ok {
			http.Error(w, "a part does not belong to the type of this gear", http.StatusBadRequest)
			return
		}

		checkID, err := insertCheck(r.Context(), tx, checkDate, checkResult, id, organizationID, clientID, note, req.Repair)
		if err != nil {
			if clientID != "" && isUniqueConstraint(err) {
				// Two copies of the request raced; the other one won.
				http.Error(w, "inspection is being saved, try again", http.StatusConflict)
				return
			}
			log.Printf("AddCheck: failed to insert check: %v", err)
			serverError(w, r, err)
			return
		}

		for _, part := range parts {
			if _, err := tx.ExecContext(r.Context(), `INSERT INTO check_parts (check_id, organization_id, part_id, part_name, position, production_date) VALUES ($1, $2, $3, $4, $5, $6)`,
				checkID, organizationID, part.partID(), part.name, part.position, part.productionDate); err != nil {
				serverError(w, r, err)
				return
			}
		}

		if checkResult == "Discarded" {
			_, err = tx.ExecContext(r.Context(), `UPDATE material SET active = $1 WHERE id = $2`, false, id)
			if err != nil {
				serverError(w, r, err)
				return
			}

			if err := leaveGroupsTx(r.Context(), tx, id, organizationID); err != nil {
				serverError(w, r, err)
				return
			}
		}

		// Repaired gear is in use again. Unlike reactivating it, this keeps
		// the inspection that discarded it in the history.
		if req.Repair {
			if _, err = tx.ExecContext(r.Context(), `UPDATE material SET active = TRUE WHERE id = $1 AND organization_id = $2`, id, organizationID); err != nil {
				serverError(w, r, err)
				return
			}
		}

		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(map[string]int{"id": checkID})
	}
}

// maxTypeParts is the most spare parts a material type has, as in
// validation.MaterialTypeRequest.
const maxTypeParts = 50

// uniqueIDs returns ids without repeats, in their first order.
func uniqueIDs(ids []int) []int {
	unique := make([]int, 0, len(ids))
	for _, id := range ids {
		if !slices.Contains(unique, id) {
			unique = append(unique, id)
		}
	}
	return unique
}

// uniquePartRefs is uniqueIDs for the parts of a repair, carrying each ID's
// name from names (index by index) along. Without names it returns nil names.
func uniquePartRefs(ids []int, names []string) ([]int, []string) {
	if len(names) == 0 || len(names) != len(ids) {
		return uniqueIDs(ids), nil
	}
	unique := make([]int, 0, len(ids))
	uniqueNames := make([]string, 0, len(ids))
	for i, id := range ids {
		if !slices.Contains(unique, id) {
			unique = append(unique, id)
			uniqueNames = append(uniqueNames, names[i])
		}
	}
	return unique, uniqueNames
}

// productionDatesOfParts returns the production month of each requested
// part by its ID, from dates given index by index with ids. A part listed
// twice takes its first month that is not empty. It reports false when
// dates does not match ids or a month is not "2006-01". The month is not
// compared with the date of the repair: one recorded offline would be
// turned down for good if the device's clock was off.
func productionDatesOfParts(ids []int, dates []string) (map[int]string, bool) {
	byID := make(map[int]string, len(dates))
	if len(dates) == 0 {
		return byID, true
	}
	if len(dates) != len(ids) {
		return nil, false
	}
	for i, date := range dates {
		date = strings.TrimSpace(date)
		if date == "" {
			continue
		}
		if !isMonth(date) {
			return nil, false
		}
		if byID[ids[i]] == "" {
			byID[ids[i]] = date
		}
	}
	return byID, true
}

// isMonth tells whether text is a month "2006-01" from the year 1900 on.
func isMonth(text string) bool {
	month, err := time.Parse("2006-01", text)
	return err == nil && month.Year() >= 1900 && month.Format("2006-01") == text
}

// maxPartName is the longest name of a part kept by its name, in characters.
const maxPartName = 100

// withPartsByName completes the parts found on the gear's type (known) with
// the requested ones that are not on it, by the name the client sent: an
// inspection saved offline may name a part that was removed from the type
// since, or the gear changed its type. Those come after the known parts, in
// the order of the request, without a part ID. A name counts once, whatever
// its case, so check_parts' key holds. It reports false if a part is missing
// and has no usable name. Each part gets its production month from dates,
// by the ID it was requested with.
func withPartsByName(known []checkPart, ids []int, names []string, dates map[int]string) ([]checkPart, bool) {
	found := make(map[int]bool, len(known))
	taken := make(map[string]bool, len(ids))
	next := 0
	parts := make([]checkPart, 0, len(ids))
	for _, p := range known {
		found[p.id] = true
		next = max(next, p.position+1)
		key := strings.ToLower(p.name)
		if !taken[key] {
			taken[key] = true
			p.productionDate = dates[p.id]
			parts = append(parts, p)
		}
	}
	for i, id := range ids {
		if found[id] {
			continue
		}
		if names == nil {
			return nil, false
		}
		name := strings.TrimSpace(names[i])
		if name == "" || utf8.RuneCountInString(name) > maxPartName {
			return nil, false
		}
		key := strings.ToLower(name)
		if !taken[key] {
			taken[key] = true
			parts = append(parts, checkPart{name: name, position: next, productionDate: dates[id]})
			next++
		}
	}
	return parts, true
}

// checkPart is a spare part as copied into a repair. An id of 0 is a part
// kept by its name only.
type checkPart struct {
	id       int
	name     string
	position int
	// productionDate is the month the new part was made, or "".
	productionDate string
}

// partID is the part's ID for check_parts.part_id, NULL for a part kept by
// its name only.
func (p checkPart) partID() any {
	if p.id == 0 {
		return nil
	}
	return p.id
}

// partsOfMaterialTx returns those of the given parts that belong to the
// current type of the material, in the order of the type's list. They are
// locked until the transaction ends, so they cannot be renamed meanwhile.
func partsOfMaterialTx(ctx context.Context, tx *sql.Tx, materialID, organizationID int, partIDs []int) ([]checkPart, error) {
	if len(partIDs) == 0 {
		return nil, nil
	}
	rows, err := tx.QueryContext(ctx, `SELECT p.id, p.name, p.position
		FROM material_type_parts p
		JOIN material m ON m.material_type_id = p.material_type_id AND m.organization_id = p.organization_id
		WHERE m.id = $1 AND m.organization_id = $2 AND p.id = ANY($3)
		ORDER BY p.position, p.id
		FOR SHARE OF p`, materialID, organizationID, pq.Array(partIDs))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var parts []checkPart
	for rows.Next() {
		var part checkPart
		if err := rows.Scan(&part.id, &part.name, &part.position); err != nil {
			return nil, err
		}
		parts = append(parts, part)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return parts, rows.Close()
}

// partsOfChecks returns the parts replaced in the given inspections of the
// organization, by inspection.
func partsOfChecks(ctx context.Context, db *sql.DB, organizationID int, checkIDs []int) (map[int][]models.ReplacedPart, error) {
	parts := make(map[int][]models.ReplacedPart)
	if len(checkIDs) == 0 {
		return parts, nil
	}
	rows, err := db.QueryContext(ctx, `SELECT check_id, part_id, part_name, production_date FROM check_parts
		WHERE organization_id = $1 AND check_id = ANY($2)
		ORDER BY check_id, position, part_name`, organizationID, pq.Array(checkIDs))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var checkID int
		var partID sql.NullInt64
		var part models.ReplacedPart
		if err := rows.Scan(&checkID, &partID, &part.Name, &part.ProductionDate); err != nil {
			return nil, err
		}
		part.PartID = nullIntPtr(partID)
		parts[checkID] = append(parts[checkID], part)
	}
	return parts, rows.Err()
}

// partNames are the names of parts, in their order; nil for none.
func partNames(parts []models.ReplacedPart) []string {
	if len(parts) == 0 {
		return nil
	}
	names := make([]string, len(parts))
	for i, part := range parts {
		names[i] = part.Name
	}
	return names
}

// replacedText lists parts for a line of text: each name, with the
// production month after it when it is known, e.g. "Nocke (Herst. 03/2025)".
func replacedText(parts []models.ReplacedPart) string {
	texts := make([]string, len(parts))
	for i, part := range parts {
		texts[i] = part.Name
		if month, err := time.Parse("2006-01", part.ProductionDate); err == nil {
			texts[i] += " (Herst. " + month.Format("01/2006") + ")"
		}
	}
	return strings.Join(texts, ", ")
}

// signOffsOfChecks returns, by inspection, the newest signed sign-off of the
// organization that covers it. Inspections without one are missing.
func signOffsOfChecks(ctx context.Context, db *sql.DB, organizationID int, checkIDs []int) (map[int]*models.CheckSignOff, error) {
	signOffs := make(map[int]*models.CheckSignOff)
	if len(checkIDs) == 0 {
		return signOffs, nil
	}
	rows, err := db.QueryContext(ctx, `SELECT DISTINCT ON (i.check_id)
			i.check_id, s.id, s.signed_at, s.signer_name, s.signer_qualification, s.signer_company
		FROM sign_off_items i
		JOIN sign_offs s ON s.id = i.sign_off_id
		WHERE i.organization_id = $1 AND s.organization_id = $1
		  AND i.check_id = ANY($2) AND s.signed_at IS NOT NULL
		ORDER BY i.check_id, s.signed_at DESC, s.id DESC`, organizationID, pq.Array(checkIDs))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var checkID int
		var s models.CheckSignOff
		if err := rows.Scan(&checkID, &s.ID, &s.SignedAt, &s.SignerName, &s.SignerQualification, &s.SignerCompany); err != nil {
			return nil, err
		}
		signOffs[checkID] = &s
	}
	return signOffs, rows.Err()
}

// leaveGroupsTx takes a discarded material out of its group and removes a
// group that is left with fewer than two members.
func leaveGroupsTx(ctx context.Context, tx *sql.Tx, materialID, organizationID int) error {
	var groupID int
	err := tx.QueryRowContext(ctx, `SELECT group_id FROM material_group_members WHERE material_id = $1 AND organization_id = $2`, materialID, organizationID).Scan(&groupID)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM material_group_members WHERE material_id = $1 AND organization_id = $2`, materialID, organizationID); err != nil {
		return err
	}
	if groupID == 0 {
		return nil
	}
	var count int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM material_group_members WHERE group_id = $1 AND organization_id = $2`, groupID, organizationID).Scan(&count); err != nil {
		return err
	}
	if count < 2 {
		if _, err := tx.ExecContext(ctx, `DELETE FROM material_groups WHERE id = $1 AND organization_id = $2`, groupID, organizationID); err != nil {
			return err
		}
	}
	return nil
}

// scanCheckResponse answers a scanned tag. Status is one of:
//   - "recorded": the inspection is stored, CheckID names it.
//   - "missing": no gear carries this tag. Nothing is stored.
//   - "inactive": the gear is deactivated. Nothing is stored.
//   - "group": the gear has active group mates, so the client asks whether
//     they are inspected too. Nothing is stored.
//
// Material is the gear as it was before the inspection.
type scanCheckResponse struct {
	Status   string                 `json:"status"`
	Material *models.MaterialDetail `json:"material,omitempty"`
	CheckID  int                    `json:"check_id,omitempty"`
}

// ScanCheck records an inspection for the gear that carries a tag, in one
// request: scanning many pieces in a row used to cost a search and then the
// inspection, one after the other, for every piece. It records only what
// needs no further question; see scanCheckResponse. Like AddCheck it is safe
// to repeat with the same client_id.
func ScanCheck(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}

		var req validation.ScanCheckRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		tagID := strings.TrimSpace(req.TagID)
		clientID := strings.ToLower(strings.TrimSpace(req.ClientID))
		if tagID == "" || !uuidPattern.MatchString(clientID) {
			http.Error(w, "tag_id and a valid client_id are required", http.StatusBadRequest)
			return
		}
		// A scan is recorded while it happens, see checkTime.
		checkDate := checkTime(r.Context(), time.Now().UTC(), req.Date, req.SentAt, true)

		answer := func(res scanCheckResponse) {
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(res)
		}

		// The same scan sent again, e.g. after the first answer was lost.
		var existingID, existingMaterial int
		err := db.QueryRowContext(r.Context(), `SELECT id, id_material FROM checks WHERE organization_id = $1 AND client_id = $2`, organizationID, clientID).Scan(&existingID, &existingMaterial)
		if err == nil {
			detail, err := fetchMaterialDetail(r.Context(), db, existingMaterial)
			if err != nil {
				serverError(w, r, err)
				return
			}
			answer(scanCheckResponse{Status: "recorded", Material: &detail, CheckID: existingID})
			return
		}
		if err != sql.ErrNoRows {
			serverError(w, r, err)
			return
		}

		var id int
		err = db.QueryRowContext(r.Context(),
			`SELECT m.id FROM material m WHERE m.organization_id = $2 AND `+codeMatchSQL(1, 3)+` ORDER BY m.created_at DESC LIMIT 1`,
			tagID, organizationID, codeSerials(tagID)).Scan(&id)
		if err == sql.ErrNoRows {
			answer(scanCheckResponse{Status: "missing"})
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}
		detail, err := fetchMaterialDetail(r.Context(), db, id)
		if err != nil {
			serverError(w, r, err)
			return
		}
		if !detail.Active {
			answer(scanCheckResponse{Status: "inactive", Material: &detail})
			return
		}
		for _, mate := range detail.LinkedMaterials {
			if mate.Active && mate.ID != id {
				answer(scanCheckResponse{Status: "group", Material: &detail})
				return
			}
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		checkID, err := insertCheck(r.Context(), tx, checkDate, req.Result, id, organizationID, clientID, "", false)
		if err != nil {
			if isUniqueConstraint(err) {
				// Two copies of the request raced; the other one won.
				http.Error(w, "inspection is being saved, try again", http.StatusConflict)
				return
			}
			serverError(w, r, err)
			return
		}
		if req.Result == "Discarded" {
			if _, err := tx.ExecContext(r.Context(), `UPDATE material SET active = false WHERE id = $1 AND organization_id = $2`, id, organizationID); err != nil {
				serverError(w, r, err)
				return
			}
			if err := leaveGroupsTx(r.Context(), tx, id, organizationID); err != nil {
				serverError(w, r, err)
				return
			}
		}
		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}
		answer(scanCheckResponse{Status: "recorded", Material: &detail, CheckID: checkID})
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

		if !requireMaterialType(w, r, db, materialTypeID, organizationID) {
			return
		}

		// collection_id puts all imported gear into that collection.
		collectionID := 0
		if s := strings.TrimSpace(r.FormValue("collection_id")); s != "" {
			collectionID, err = strconv.Atoi(s)
			if err != nil || collectionID < 0 {
				http.Error(w, "invalid collection_id", http.StatusBadRequest)
				return
			}
		}
		if !requireCollection(w, r, db, collectionID, organizationID) {
			return
		}

		result, err := importFromCSV(db, file, materialTypeID, collectionID, createdAt, organizationID)
		if errors.Is(err, errBadCSV) {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if err != nil {
			serverError(w, r, err)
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

		pdfBytes, err := generatePDFBytes(r.Context(), db, startDate, endDate, title, organizationID, parseReportOptions(r))
		if err != nil {
			serverError(w, r, err)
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
			serverError(w, r, err)
			return
		}

		detailed, err := getDetailedChecks(db, startDate, endDate, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}

		open, err := getOpenMaterials(db, startDate, endDate, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}

		repairs, err := getRepairCounts(db, startDate, endDate, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}

		firstCheckDate, err := getFirstCheckDate(r.Context(), db, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]interface{}{
			"summary":          stats,
			"detailed":         detailed,
			"open":             open,
			"repairs":          repairs,
			"first_check_date": firstCheckDate,
		})
	}
}

// reportOptions narrow the PDF report. The zero value is the report as it
// always was: every type, the inspected gear only.
type reportOptions struct {
	// types limits the report to these material types; empty means all.
	types map[int]bool
	// open adds the gear that was not inspected in the range.
	open bool
	// noChecked leaves out the gear that was inspected.
	noChecked bool
	// repairs adds the gear repaired in the range, with how often.
	repairs bool
	// collections limits the report to the gear in these collections;
	// empty means all gear, in a collection or not.
	collections map[int]bool
	// columns are the columns of the tables, from reportColumns; nil means
	// defaultReportColumns.
	columns []string
	// noNotes leaves out the notes and replaced parts below the inspections.
	noNotes bool
	// noSignature leaves out the signature: the sign-offs of the inspections
	// as well as the empty fields.
	noSignature bool
}

// hasColumn reports whether the tables show the column, one of reportColumns.
func (o reportOptions) hasColumn(key string) bool {
	if o.columns == nil {
		return slices.Contains(defaultReportColumns, key)
	}
	return slices.Contains(o.columns, key)
}

func (o reportOptions) wants(materialTypeID int) bool {
	return len(o.types) == 0 || o.types[materialTypeID]
}

// wantsCollection reports whether gear in the collection (nil for none) is in the report.
func (o reportOptions) wantsCollection(collectionID *int) bool {
	if len(o.collections) == 0 {
		return true
	}
	return collectionID != nil && o.collections[*collectionID]
}

// collectionOf turns a scanned collection_id into *int.
func collectionOf(id sql.NullInt32) *int {
	if !id.Valid {
		return nil
	}
	v := int(id.Int32)
	return &v
}

// parseReportOptions reads from the query:
//   - "types" and "collections": comma-separated IDs the report is limited to
//   - "sections": comma-separated "checked", "open", "repairs"; without it
//     the report shows the inspected gear
//   - "columns": comma-separated reportColumns; without it, or with none
//     known, defaultReportColumns
//   - "notes=off" and "signature=off" leave out the notes of the
//     inspections and the signature
func parseReportOptions(r *http.Request) reportOptions {
	var opts reportOptions
	if columns := r.URL.Query().Get("columns"); columns != "" {
		chosen := strings.Split(columns, ",")
		for i := range chosen {
			chosen[i] = strings.TrimSpace(chosen[i])
		}
		// In the order of the table, each once.
		for _, key := range reportColumns {
			if slices.Contains(chosen, key) {
				opts.columns = append(opts.columns, key)
			}
		}
	}
	opts.noNotes = r.URL.Query().Get("notes") == "off"
	opts.noSignature = r.URL.Query().Get("signature") == "off"
	for _, part := range strings.Split(r.URL.Query().Get("types"), ",") {
		if id, err := strconv.Atoi(strings.TrimSpace(part)); err == nil {
			if opts.types == nil {
				opts.types = map[int]bool{}
			}
			opts.types[id] = true
		}
	}
	for _, part := range strings.Split(r.URL.Query().Get("collections"), ",") {
		if id, err := strconv.Atoi(strings.TrimSpace(part)); err == nil {
			if opts.collections == nil {
				opts.collections = map[int]bool{}
			}
			opts.collections[id] = true
		}
	}
	if sections := strings.TrimSpace(r.URL.Query().Get("sections")); sections != "" {
		opts.noChecked = true
		for _, part := range strings.Split(sections, ",") {
			switch strings.TrimSpace(part) {
			case "checked":
				opts.noChecked = false
			case "open":
				opts.open = true
			case "repairs":
				opts.repairs = true
			}
		}
	}
	return opts
}

// SetMaterialTag puts another tag on a material and changes nothing else:
// the worn QR sticker becomes an NFC chip, a serial number becomes a tag.
// Like a tag swapped in the edit form, the new tag counts as an inspection.
// The same tag again changes nothing and records nothing.
func SetMaterialTag(getDB func() *sql.DB) http.HandlerFunc {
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

		var req validation.SetMaterialTagRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		tagID := strings.TrimSpace(req.TagID)
		if len(tagID) < 5 {
			http.Error(w, "tag_id must be at least 5 characters", http.StatusBadRequest)
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		var current sql.NullString
		err = tx.QueryRowContext(r.Context(),
			`SELECT tag_id FROM material WHERE id = $1 AND organization_id = $2 FOR UPDATE`, id, organizationID).Scan(&current)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "material not found", http.StatusNotFound)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}

		if !current.Valid || current.String != tagID {
			_, err = tx.ExecContext(r.Context(),
				`UPDATE material SET tag_id = $1 WHERE id = $2 AND organization_id = $3`, tagID, id, organizationID)
			if err != nil {
				if isUniqueConstraint(err) {
					http.Error(w, "material with this tag_id already exists", http.StatusConflict)
					return
				}
				serverError(w, r, err)
				return
			}
			if _, err = insertCheck(r.Context(), tx, time.Now().UTC(), "Passed", id, organizationID, "", "", false); err != nil {
				serverError(w, r, err)
				return
			}
			if err := tx.Commit(); err != nil {
				serverError(w, r, err)
				return
			}
		}

		detail, err := fetchMaterialDetail(r.Context(), db, id)
		if err != nil {
			serverError(w, r, err)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(detail)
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
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		// Update material active status
		res, err := tx.ExecContext(r.Context(), `UPDATE material SET active = $1 WHERE id = $2 AND organization_id = $3`, req.Active, id, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}

		affected, err := res.RowsAffected()
		if err != nil {
			serverError(w, r, err)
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
				serverError(w, r, err)
				return
			}

			if groupID > 0 {
				// Remove material from group
				_, err = tx.ExecContext(r.Context(), `DELETE FROM material_group_members WHERE material_id = $1 AND organization_id = $2`, id, organizationID)
				if err != nil {
					serverError(w, r, err)
					return
				}

				// Check remaining members
				var count int
				err = tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM material_group_members WHERE group_id = $1 AND organization_id = $2`, groupID, organizationID).Scan(&count)
				if err != nil {
					serverError(w, r, err)
					return
				}
				if count < 2 {
					_, err = tx.ExecContext(r.Context(), `DELETE FROM material_groups WHERE id = $1 AND organization_id = $2`, groupID, organizationID)
					if err != nil {
						serverError(w, r, err)
						return
					}
				}
			}
		}

		// Reactivating takes back a discard made by mistake: the newest
		// inspection is removed if it discarded the gear. An older discard,
		// e.g. one a repair followed, stays in the history.
		if req.Active {
			_, err = tx.ExecContext(r.Context(), `
				DELETE FROM checks
				WHERE result = 'Discarded' AND id = (
					SELECT c.id
					FROM checks c
					WHERE c.id_material = $1 AND c.organization_id = $2
					ORDER BY c.date DESC, c.id DESC
					LIMIT 1
				)`, id, organizationID)
			if err != nil {
				serverError(w, r, err)
				return
			}
		}

		// Commit transaction
		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}

		detail, err := fetchMaterialDetail(r.Context(), db, id)
		if err != nil {
			serverError(w, r, err)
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
			if !requireMaterialType(w, r, db, req.MaterialTypeID, organizationID) {
				return
			}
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

		if req.CollectionID != nil {
			if !requireCollection(w, r, db, *req.CollectionID, organizationID) {
				return
			}
			setParts = append(setParts, fmt.Sprintf("collection_id = $%d", argCount))
			args = append(args, nullableCollection(*req.CollectionID))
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

		query := fmt.Sprintf("UPDATE material SET %s WHERE uuid = ANY(ARRAY[%s]::uuid[]) AND organization_id = $%d",
			strings.Join(setParts, ", "),
			strings.Join(uuidPlaceholders, ","),
			argCount) // organization_id
		args = append(args, organizationID)

		res, err := db.ExecContext(r.Context(), query, args...)
		if err != nil {
			serverError(w, r, err)
			return
		}

		affected, err := res.RowsAffected()
		if err != nil {
			serverError(w, r, err)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]interface{}{
			"updated_count": affected,
			"uuids":         req.UUIDs,
		})
	}
}

// requireMaterialType reports whether the material type belongs to the
// organization, and answers the request if it does not. Without this check a
// member could attach the material type of another organization to their gear
// and read its name back.
func requireMaterialType(w http.ResponseWriter, r *http.Request, db *sql.DB, materialTypeID, organizationID int) bool {
	var exists bool
	err := db.QueryRowContext(r.Context(),
		`SELECT EXISTS(SELECT 1 FROM material_type WHERE id = $1 AND organization_id = $2)`,
		materialTypeID, organizationID).Scan(&exists)
	if err != nil {
		serverError(w, r, err)
		return false
	}
	if !exists {
		http.Error(w, "material type not found", http.StatusBadRequest)
	}
	return exists
}

// nullableTag stores a missing tag as NULL, so that any number of pieces of
// gear without a tag fit under the unique constraint.
func nullableTag(tagID string) sql.NullString {
	tagID = strings.TrimSpace(tagID)
	return sql.NullString{String: tagID, Valid: tagID != ""}
}

func fetchMaterialDetail(ctx context.Context, db *sql.DB, id int) (models.MaterialDetail, error) {
	organizationID, ok := ctx.Value("organization_id").(int)
	if !ok {
		return models.MaterialDetail{}, fmt.Errorf("organization_id not found in context")
	}
	query := `
SELECT m.id, m.uuid, COALESCE(m.tag_id, ''), m.serial_number, m.alt_name, m.material_type_id, m.created_at, m.active, mt.name, m.info, m.production_date,
       COALESCE(to_char(m.first_use_date, 'YYYY-MM-DD'), ''), m.organization_id,
       mgm.group_id, mt.check_interval_days, m.collection_id, COALESCE(col.name, '')
FROM material m
LEFT JOIN material_type mt ON m.material_type_id = mt.id
LEFT JOIN material_group_members mgm ON m.id = mgm.material_id AND mgm.organization_id = m.organization_id
LEFT JOIN collections col ON col.id = m.collection_id AND col.organization_id = m.organization_id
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
	var collectionID sql.NullInt32
	if err := row.Scan(&detail.ID, &detail.UUID, &detail.TagID, &detail.SerialNumber, &altName, &detail.MaterialTypeID, &createdAt, &detail.Active, &materialTypeName, &info, &productionDate, &detail.FirstUseDate, &detail.OrganizationID, &groupID, &checkIntervalDays, &collectionID, &detail.CollectionName); err != nil {
		return detail, err
	}
	if collectionID.Valid {
		cid := int(collectionID.Int32)
		detail.CollectionID = &cid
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

	checksRows, err := db.QueryContext(ctx, `SELECT c.id, c.date, c.result, c.id_material, c.organization_id, COALESCE(u.name, ''), c.note, c.repair, COALESCE(c.client_id::text, '')
		FROM checks c LEFT JOIN users u ON u.id = c.checked_by
		WHERE c.id_material = $1 AND c.organization_id = $2 ORDER BY c.date DESC`, id, organizationID)
	if err != nil {
		return detail, err
	}
	defer checksRows.Close()

	for checksRows.Next() {
		var check models.Check
		var date sql.NullTime
		if err := checksRows.Scan(&check.ID, &date, &check.Result, &check.MaterialID, &check.OrganizationID, &check.CheckedByName, &check.Note, &check.Repair, &check.ClientID); err != nil {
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
	checksRows.Close()

	checkIDs := make([]int, len(detail.Checks))
	for i, check := range detail.Checks {
		checkIDs[i] = check.ID
	}
	parts, err := partsOfChecks(ctx, db, organizationID, checkIDs)
	if err != nil {
		return detail, err
	}
	signOffs, err := signOffsOfChecks(ctx, db, organizationID, checkIDs)
	if err != nil {
		return detail, err
	}
	for i := range detail.Checks {
		detail.Checks[i].ReplacedParts = parts[detail.Checks[i].ID]
		detail.Checks[i].Parts = partNames(detail.Checks[i].ReplacedParts)
		detail.Checks[i].SignOff = signOffs[detail.Checks[i].ID]
	}

	// The checks are sorted newest first. Same overdue rule as overdueSQL in stats.go.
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
SELECT m.id, m.uuid, COALESCE(m.tag_id, ''), m.alt_name, mt.name as material_type_name, m.active,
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
ORDER BY m.tag_id`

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

		if err := rows.Scan(&lm.ID, &lm.UUID, &lm.TagID, &altName, &materialTypeName, &lm.Active,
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

		// Calculate overdue status; same rule as overdueSQL in stats.go.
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

// clockTolerance is how far a device's clock may be off before the server
// stops believing it.
const clockTolerance = 2 * time.Minute

// checkTime decides when an inspection happened. The device names the moment
// (date), because an inspection made without a connection arrives later. Its
// clock may be wrong, though: a laptop that sat unused for months once filed
// a morning of inspections under a day in January. So the device also sends
// what its clock shows while sending (sentAt), and the difference to the
// server's clock is taken out of the date.
//
// A date without a time of day was chosen by a person and stays as it is.
// live marks requests that are only ever made at the moment of the
// inspection: from a device that sends no sentAt, their date must be close
// to now. No inspection lies in the future.
func checkTime(ctx context.Context, now time.Time, date, sentAt string, live bool) time.Time {
	date = strings.TrimSpace(date)
	if date == "" {
		return now
	}
	parsed, err := parseFlexibleTimestamp(date)
	if err != nil {
		return now
	}
	if len(date) == len("2006-01-02") {
		return parsed
	}

	result := parsed
	if sent, err := time.Parse(time.RFC3339, strings.TrimSpace(sentAt)); err == nil {
		if skew := now.Sub(sent); skew.Abs() > clockTolerance {
			result = parsed.Add(skew)
		}
	} else if live && now.Sub(parsed).Abs() > clockTolerance {
		result = now
	}
	if result.After(now.Add(clockTolerance)) {
		result = now
	}
	if !result.Equal(parsed) {
		log.Printf("checkTime: user %v sent the inspection date %s, stored %s (device clock off)",
			ctx.Value("user_id"), parsed.Format(time.RFC3339), result.Format(time.RFC3339))
	}
	return result
}

// insertCheck records an inspection. The inspector is the signed-in user of
// the request the context belongs to. clientID is the ID the client chose for
// the inspection, or "". note is what the inspector wrote down, and repair
// marks the inspection as the record of a repair.
func insertCheck(ctx context.Context, tx *sql.Tx, date time.Time, result string, materialID, organizationID int, clientID, note string, repair bool) (int, error) {
	var checkedBy sql.NullInt64
	if userID, ok := ctx.Value("user_id").(int); ok {
		checkedBy = sql.NullInt64{Int64: int64(userID), Valid: true}
	}
	client := sql.NullString{String: clientID, Valid: clientID != ""}

	var id int
	err := tx.QueryRowContext(ctx,
		`INSERT INTO checks (date, result, id_material, organization_id, checked_by, client_id, note, repair) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
		date, result, materialID, organizationID, checkedBy, client, note, repair,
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

// errBadCSV marks a file that cannot be imported at all. Its text is meant
// for the user.
var errBadCSV = errors.New("invalid csv file")

func importFromCSV(db *sql.DB, reader io.Reader, materialTypeID, collectionID int, createdAt time.Time, organizationID int) (*importResult, error) {
	csvReader := csv.NewReader(reader)
	csvReader.Comma = ';'

	headers, err := csvReader.Read()
	if err != nil {
		return nil, fmt.Errorf("%w: the file has no header row", errBadCSV)
	}
	for i, h := range headers {
		headers[i] = strings.ToLower(strings.TrimSpace(h))
	}

	tagIndex := -1
	altNameIndex := -1
	dateIndex := -1

	for i, header := range headers {
		switch header {
		case "tag_id", "uuid": // "uuid" is the old name of the column
			tagIndex = i
		case "alt_name":
			altNameIndex = i
		case "date":
			dateIndex = i
		}
	}

	if tagIndex == -1 || dateIndex == -1 {
		return nil, fmt.Errorf("%w: it needs the columns 'tag_id' and 'date'", errBadCSV)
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

		tagID := strings.TrimSpace(record[tagIndex])
		altName := ""
		if altNameIndex != -1 && altNameIndex < len(record) {
			altName = strings.TrimSpace(record[altNameIndex])
		}
		checkDateStr := strings.TrimSpace(record[dateIndex])

		checkDate, err := time.Parse("02.01.2006", checkDateStr)
		if err != nil {
			result.FailureCount++
			result.Errors = append(result.Errors, fmt.Sprintf("invalid date format for tag_id %s: %s", tagID, checkDateStr))
			continue
		}

		var existingID int
		err = tx.QueryRow("SELECT id FROM material WHERE tag_id = $1 AND organization_id = $2", tagID, organizationID).Scan(&existingID)
		if err != nil && err != sql.ErrNoRows {
			result.FailureCount++
			log.Printf("importFromCSV: checking tag_id %s: %v", tagID, err)
			result.Errors = append(result.Errors, fmt.Sprintf("could not check tag_id %s", tagID))
			continue
		}
		if existingID > 0 {
			result.FailureCount++
			result.Errors = append(result.Errors, fmt.Sprintf("material with tag_id %s already exists", tagID))
			continue
		}

		var materialID int64
		err = tx.QueryRow(`INSERT INTO material (tag_id, alt_name, material_type_id, created_at, active, info, production_date, organization_id, collection_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
			nullableTag(tagID), altName, materialTypeID, createdAt, true, "", "", organizationID, nullableCollection(collectionID)).Scan(&materialID)
		if err != nil {
			result.FailureCount++
			log.Printf("importFromCSV: inserting material with tag_id %s: %v", tagID, err)
			result.Errors = append(result.Errors, fmt.Sprintf("failed to insert material with tag_id %s", tagID))
			continue
		}

		_, err = tx.Exec("INSERT INTO checks (date, result, id_material, organization_id) VALUES ($1, $2, $3, $4)", checkDate, "Passed", materialID, organizationID)
		if err != nil {
			result.FailureCount++
			log.Printf("importFromCSV: inserting check for tag_id %s: %v", tagID, err)
			result.Errors = append(result.Errors, fmt.Sprintf("failed to insert check for tag_id %s", tagID))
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
	MaterialTypeID int    `json:"material_type_id"`
	MaterialType   string `json:"material_type"`
	PassedCount    int    `json:"passed_count"`
	DiscardedCount int    `json:"discarded_count"`
}

type detailedCheck struct {
	MaterialID     int       `json:"material_id"`
	MaterialTypeID int       `json:"material_type_id"`
	MaterialType   string    `json:"material_type"`
	TagID          string    `json:"tag_id"`
	AltName        string    `json:"alt_name"`
	CheckDate      time.Time `json:"check_date"`
	CheckResult    string    `json:"check_result"`
	// Note and Repair as in models.Check.
	Note   string `json:"note,omitempty"`
	Repair bool   `json:"repair,omitempty"`
	// Parts are the names of the parts replaced in the inspection.
	Parts []string `json:"parts,omitempty"`
	// ReplacedParts are the same parts as in models.Check.
	ReplacedParts []models.ReplacedPart `json:"replaced_parts,omitempty"`
}

// openMaterial is a piece of gear in use that was not inspected in a range.
type openMaterial struct {
	ID             int    `json:"id"`
	MaterialTypeID int    `json:"material_type_id"`
	MaterialType   string `json:"material_type"`
	TagID          string `json:"tag_id"`
	AltName        string `json:"alt_name"`
	// LastCheckDate is the latest inspection at any time, nil if there is none.
	LastCheckDate *time.Time `json:"last_check_date"`
	// CollectionID is the collection the gear is in, nil for none.
	CollectionID *int `json:"collection_id,omitempty"`
}

func getStatistics(db *sql.DB, startDate, endDate time.Time, organizationID int) ([]statistic, error) {
	query := `
        SELECT 
            mt.id AS material_type_id,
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
        GROUP BY mt.id, mt.name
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
		if err := rows.Scan(&s.MaterialTypeID, &s.MaterialType, &s.PassedCount, &s.DiscardedCount); err != nil {
			return nil, err
		}
		stats = append(stats, s)
	}
	return stats, rows.Err()
}

func getDetailedChecks(db *sql.DB, startDate, endDate time.Time, organizationID int) ([]detailedCheck, error) {
	query := `
        SELECT 
            m.id,
            mt.id AS material_type_id,
            mt.name AS material_type,
            COALESCE(m.tag_id, '') AS tag_id,
            COALESCE(m.alt_name, '') AS alt_name,
            latest_checks.date AS check_date,
            latest_checks.result AS check_result,
            latest_checks.note,
            latest_checks.repair,
            latest_checks.id
        FROM (
            SELECT DISTINCT ON (c.id_material)
                c.id,
                c.id_material,
                c.date,
                c.result,
                c.note,
                c.repair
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
	var checkIDs []int
	for rows.Next() {
		var check detailedCheck
		var checkDate sql.NullTime
		var checkID int
		if err := rows.Scan(&check.MaterialID, &check.MaterialTypeID, &check.MaterialType, &check.TagID, &check.AltName, &checkDate, &check.CheckResult, &check.Note, &check.Repair, &checkID); err != nil {
			return nil, fmt.Errorf("scanning detailed check row failed: %w", err)
		}
		if checkDate.Valid {
			check.CheckDate = checkDate.Time
		}
		checks = append(checks, check)
		checkIDs = append(checkIDs, checkID)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating over detailed checks: %w", err)
	}
	rows.Close()

	parts, err := partsOfChecks(context.Background(), db, organizationID, checkIDs)
	if err != nil {
		return nil, fmt.Errorf("querying parts of detailed checks failed: %w", err)
	}
	for i, id := range checkIDs {
		checks[i].ReplacedParts = parts[id]
		checks[i].Parts = partNames(parts[id])
	}

	return checks, nil
}

// getOpenMaterials lists the gear in use that has no inspection in the range:
// what is still to do in an inspection round. Gear that was added after the
// range ended is left out, it could not have been inspected then.
func getOpenMaterials(db *sql.DB, startDate, endDate time.Time, organizationID int) ([]openMaterial, error) {
	query := `
        SELECT
            m.id,
            mt.id,
            mt.name,
            COALESCE(m.tag_id, ''),
            COALESCE(m.alt_name, ''),
            (SELECT MAX(c.date) FROM checks c WHERE c.id_material = m.id AND c.organization_id = $1),
            m.collection_id
        FROM material m
        JOIN material_type mt ON m.material_type_id = mt.id
        WHERE m.organization_id = $1 AND mt.organization_id = $1
          AND m.active
          AND (m.created_at IS NULL OR m.created_at <= $3)
          AND NOT EXISTS (
              SELECT 1 FROM checks c
              WHERE c.id_material = m.id AND c.organization_id = $1 AND c.date BETWEEN $2 AND $3
          )
        ORDER BY mt.name, m.alt_name, m.tag_id, m.id
    `
	rows, err := db.Query(query, organizationID, startDate, endDate)
	if err != nil {
		return nil, fmt.Errorf("querying open gear failed: %w", err)
	}
	defer rows.Close()

	var open []openMaterial
	for rows.Next() {
		var m openMaterial
		var last sql.NullTime
		var collectionID sql.NullInt32
		if err := rows.Scan(&m.ID, &m.MaterialTypeID, &m.MaterialType, &m.TagID, &m.AltName, &last, &collectionID); err != nil {
			return nil, fmt.Errorf("scanning open gear failed: %w", err)
		}
		if last.Valid {
			m.LastCheckDate = &last.Time
		}
		m.CollectionID = collectionOf(collectionID)
		open = append(open, m)
	}
	return open, rows.Err()
}

// clip shortens text to at most n characters.
func clip(text string, n int) string {
	if runes := []rune(text); len(runes) > n {
		return string(runes[:n])
	}
	return text
}

// generatePDFBytes renders the inspection report. It returns nil when the
// chosen sections have no rows.
func generatePDFBytes(ctx context.Context, db *sql.DB, startDate, endDate time.Time, title string, organizationID int, opts reportOptions) ([]byte, error) {
	var data [][]string
	// notes[i] is printed below data[i]; empty for an inspection without one.
	var notes []string
	// checkIDs[i] is the inspection of data[i].
	var checkIDs []int
	if !opts.noChecked {
		query := `
    SELECT COALESCE(m.tag_id, ''), COALESCE(m.alt_name, ''), mt.id, mt.name AS material_type, c.date as last_check_date, c.result as last_check_result, c.note, c.repair, m.collection_id, c.id, COALESCE(u.name, '')
    FROM material m
    JOIN material_type mt ON m.material_type_id = mt.id
    JOIN checks c ON c.id_material = m.id
    LEFT JOIN users u ON u.id = c.checked_by
    WHERE c.date BETWEEN $1 AND $2 AND m.organization_id = $3 AND mt.organization_id = $4 AND c.organization_id = $5
      AND c.date = (
          SELECT MAX(c2.date)
          FROM checks c2
          WHERE c2.id_material = m.id AND c2.organization_id = $6
            AND c2.date BETWEEN $7 AND $8
      )
    ORDER BY c.result DESC, mt.name, m.tag_id, m.alt_name
    `
		rows, err := db.QueryContext(ctx, query, startDate, endDate, organizationID, organizationID, organizationID, organizationID, startDate, endDate)
		if err != nil {
			return nil, fmt.Errorf("querying checks for PDF export failed: %w", err)
		}
		defer rows.Close()

		// The repairs among the rows, for the parts they replaced.
		repairRows := make(map[int]int) // check ID -> index in data
		for rows.Next() {
			var tagID, altName, materialType, result, note, inspector string
			var materialTypeID, checkID int
			var repair bool
			var checkDate sql.NullTime
			var collectionID sql.NullInt32
			if err := rows.Scan(&tagID, &altName, &materialTypeID, &materialType, &checkDate, &result, &note, &repair, &collectionID, &checkID, &inspector); err != nil {
				return nil, fmt.Errorf("scanning row for PDF export failed: %w", err)
			}
			if !opts.wants(materialTypeID) || !opts.wantsCollection(collectionOf(collectionID)) {
				continue
			}

			if repair {
				repairRows[checkID] = len(data)
			}
			data = append(data, append(checkedRow(tagID, altName, materialType, checkDate.Time, result, repair), clip(inspector, 30)))
			checkIDs = append(checkIDs, checkID)
			if note = strings.Join(strings.Fields(note), " "); note != "" {
				if repair {
					note = "Instandsetzung: " + note
				} else {
					note = "Notiz: " + note
				}
			}
			notes = append(notes, note)
		}
		if err := rows.Err(); err != nil {
			return nil, fmt.Errorf("error iterating over rows for PDF export: %w", err)
		}
		rows.Close()

		if opts.noNotes {
			notes = nil
		} else {
			// A repair names the replaced parts first, before its note.
			repairIDs := make([]int, 0, len(repairRows))
			for checkID := range repairRows {
				repairIDs = append(repairIDs, checkID)
			}
			parts, err := partsOfChecks(ctx, db, organizationID, repairIDs)
			if err != nil {
				return nil, fmt.Errorf("querying replaced parts for PDF export failed: %w", err)
			}
			for checkID, replaced := range parts {
				n := repairRows[checkID]
				line := "Getauscht: " + replacedText(replaced)
				if notes[n] != "" {
					line += " · " + notes[n]
				}
				notes[n] = line
			}
		}
	}

	var openData [][]string
	if opts.open {
		open, err := getOpenMaterials(db, startDate, endDate, organizationID)
		if err != nil {
			return nil, err
		}
		for _, m := range open {
			if !opts.wants(m.MaterialTypeID) || !opts.wantsCollection(m.CollectionID) {
				continue
			}
			last := "nie"
			if m.LastCheckDate != nil {
				last = m.LastCheckDate.Format("02.01.2006")
			}
			openData = append(openData, []string{clip(m.TagID, 30), clip(m.AltName, 30), m.MaterialType, last})
		}
	}

	var repairData [][]string
	var repairNotes []string
	if opts.repairs {
		repairs, err := getRepairCounts(db, startDate, endDate, organizationID)
		if err != nil {
			return nil, err
		}
		repairData, repairNotes = repairReportRows(repairs, opts)
	}

	if len(data) == 0 && len(openData) == 0 && len(repairData) == 0 {
		return nil, nil
	}

	// The sign-offs of the inspections take the place of the empty fields
	// to sign.
	var signOffs []reportSignOff
	var covering []int
	if !opts.noSignature && len(checkIDs) > 0 {
		var err error
		signOffs, covering, err = reportSignOffs(ctx, db, organizationID, checkIDs)
		if err != nil {
			return nil, fmt.Errorf("querying the sign-offs for PDF export failed: %w", err)
		}
	}
	checked := reportTable{keys: checkedColumns, headers: checkedReportHeaders, rows: data}
	if cells := signOffCells(covering, len(signOffs)); cells != nil {
		checked.keys = append(slices.Clone(checked.keys), columnSignOff)
		checked.headers = append(slices.Clone(checked.headers), "Abnahme")
		for i := range checked.rows {
			checked.rows[i] = append(checked.rows[i], cells[i])
		}
	}

	logo, err := readReportLogo(ctx, db, organizationID)
	if err != nil {
		return nil, err
	}
	pdf, tr := newReportPDF(title, logo)

	// The headings tell the tables apart; the report with the inspected gear
	// alone needs none.
	period := fmt.Sprintf("%s bis %s", startDate.Format("02.01.2006"), endDate.Format("02.01.2006"))
	if len(data) > 0 {
		heading := ""
		if opts.open || len(repairData) > 0 {
			heading = fmt.Sprintf("Geprüft, %s: %d", period, len(data))
		}
		headers, rows := checked.pick(opts)
		drawReportTable(pdf, tr, []string{heading}, headers, rows, notes)
		// The sign-offs belong to these inspections, not to the tables of
		// open or repaired gear below.
		if len(signOffs) > 0 {
			uncovered := len(slices.DeleteFunc(slices.Clone(covering), func(n int) bool { return n > 0 }))
			drawReportSignOffs(pdf, tr, signOffs, uncovered)
		}
	}
	if len(openData) > 0 {
		headers, rows := reportTable{
			keys:    []string{columnTag, columnName, columnType, columnLastCheck},
			headers: []string{"Tag-ID", "Name", "Material Variante", "Letzte Prüfung"},
			rows:    openData,
		}.pick(opts)
		drawReportTable(pdf, tr, []string{fmt.Sprintf("Nicht geprüft, %s: %d", period, len(openData))}, headers, rows, nil)
	}
	if len(repairData) > 0 {
		headers, rows := reportTable{
			keys:    []string{columnTag, columnName, columnType, columnCount, columnLastRepair},
			headers: []string{"Tag-ID", "Name", "Material Variante", "Anzahl", "Zuletzt"},
			rows:    repairData,
		}.pick(opts)
		drawReportTable(pdf, tr, []string{fmt.Sprintf("Instandsetzungen, %s: %d", period, len(repairData))}, headers, rows, repairNotes)
	}

	// Without a sign-off, fields to sign by hand end the report, as always.
	if !opts.noSignature && len(signOffs) == 0 {
		drawEmptySignature(pdf, tr, "")
	}

	return reportPDFBytes(pdf)
}

// checkedHeaders are the columns of the "Geprüft" table; checkedRow fills them.
var checkedHeaders = []string{"Tag-ID", "Alter Name", "Material Variante", "Zeitpunkt der Kontrolle", "Ergebnis"}

// checkedRow is a row of the "Geprüft" table. A zero date stays empty.
func checkedRow(tagID, altName, materialType string, date time.Time, result string, repair bool) []string {
	formattedDate := ""
	if !date.IsZero() {
		formattedDate = date.Format("02.01.2006 15:04")
	}
	if repair {
		result = "Instand gesetzt"
	} else if result == "Passed" {
		result = "Bestanden"
	} else if result == "Discarded" {
		result = "Durchgefallen"
	}
	if len(altName) > 14 {
		altName = ""
	}
	return []string{clip(tagID, 30), altName, materialType, formattedDate, result}
}

// newReportPDF starts an A4 PDF with the header and footer of the reports:
// the organization's logo, if there is one, the title and the page numbers.
// tr turns text into the encoding of the PDF fonts.
func newReportPDF(title string, logo *reportLogo) (*gofpdf.Fpdf, func(string) string) {
	pdf := gofpdf.New("P", "mm", "A4", "")
	tr := pdf.UnicodeTranslatorFromDescriptor("cp1252")

	logoWidth, logoHeight := 0.0, 0.0
	if logo != nil {
		pdf.RegisterImageOptionsReader(reportLogoName, reportLogoOptions, bytes.NewReader(logo.data))
		if err := pdf.Error(); err != nil {
			// The upload checked it; a logo that still fails leaves the
			// report without one rather than without the report.
			log.Printf("leaving out the logo of the report: %v", err)
			pdf.ClearError()
		} else {
			logoWidth, logoHeight = fitLogo(logo.width, logo.height)
		}
	}

	pdf.SetHeaderFunc(func() {
		// The logo sits on the left, its middle level with the title's.
		if logoWidth > 0 {
			pdf.ImageOptions(reportLogoName, 15, 15-logoHeight/2, logoWidth, logoHeight, false, reportLogoOptions, 0, "")
		}
		// The title stays in the middle of the page, clear of the logo; a
		// long one gets a smaller font.
		inset := 0.0
		if logoWidth > 0 {
			inset = logoWidth + 5
		}
		width := 180 - 2*inset
		text := tr(title)
		size := 16.0
		pdf.SetFont("Arial", "B", size)
		for size > 10 && pdf.GetStringWidth(text) > width-2 {
			size--
			pdf.SetFont("Arial", "B", size)
		}
		pdf.SetY(10)
		pdf.SetX(15 + inset)
		pdf.CellFormat(width, 10, fitCell(pdf, text, width-2), "", 0, "C", false, 0, "")
		pdf.Ln(12)
	})
	pdf.SetFooterFunc(func() {
		pdf.SetY(-15)
		pdf.SetFont("Arial", "I", 8)
		pdf.CellFormat(0, 10, tr(fmt.Sprintf("Seite %d/{nb}", pdf.PageNo())), "", 0, "C", false, 0, "")
	})
	pdf.AliasNbPages("")
	pdf.SetAutoPageBreak(true, 15)
	return pdf, tr
}

// drawReportTable starts a page and fills it with one table, repeating the
// column headers, and the heading if there is one, on every further page.
// The first heading line is bold; further lines are smaller and push the
// table down. A row with a note gets it in a line of its own below, as wide
// as the table.
func drawReportTable(pdf *gofpdf.Fpdf, tr func(string) string, heading []string, headers []string, rows [][]string, notes []string) {
	const tableFontSize = 8.0
	const rowHeight = 6.0
	const extraLineHeight = 5.0

	pdf.SetFont("Arial", "", tableFontSize)
	colWidths := []float64{}
	extraMargin := 2.0
	for i, header := range headers {
		// The header is printed in bold, which is wider.
		pdf.SetFont("Arial", "B", tableFontSize)
		maxWidth := pdf.GetStringWidth(tr(header)) + extraMargin
		pdf.SetFont("Arial", "", tableFontSize)
		for _, row := range rows {
			cellWidth := pdf.GetStringWidth(tr(row[i])) + extraMargin
			if cellWidth > maxWidth {
				maxWidth = cellWidth
			}
		}
		colWidths = append(colWidths, maxWidth)
	}

	// Many or long columns are narrowed to fit the page; their text is cut.
	// The tag ID, which tells the pieces apart, is cut last.
	colWidths = fitColumnWidths(colWidths, maxTableWidth, slices.Index(headers, "Tag-ID"))
	tableWidth := 0.0
	for _, w := range colWidths {
		tableWidth += w
	}
	// A table of short cells would leave a note only a narrow column; the
	// columns share the room it needs by their widths.
	if hasNote := slices.ContainsFunc(notes, func(n string) bool { return n != "" }); hasNote && tableWidth < 150 {
		for i := range colWidths {
			colWidths[i] *= 150 / tableWidth
		}
		tableWidth = 150
	}
	tableX := (210 - tableWidth) / 2 // Center on A4 width (210mm)

	tableY := 40.0
	if len(heading) > 1 {
		tableY += float64(len(heading)-1) * extraLineHeight
	}
	printTableHeader := func() {
		for i, line := range heading {
			if line == "" {
				continue
			}
			if i == 0 {
				pdf.SetY(30)
				pdf.SetFont("Arial", "B", 10)
				pdf.CellFormat(0, 8, tr(line), "", 0, "C", false, 0, "")
			} else {
				pdf.SetY(38 + float64(i-1)*extraLineHeight)
				pdf.SetFont("Arial", "", 9)
				pdf.CellFormat(0, extraLineHeight, tr(line), "", 0, "C", false, 0, "")
			}
		}
		pdf.SetY(tableY)
		pdf.SetFont("Arial", "B", tableFontSize)
		pdf.SetX(tableX)
		for i, header := range headers {
			pdf.CellFormat(colWidths[i], rowHeight, fitCell(pdf, tr(header), colWidths[i]-extraMargin), "1", 0, "C", false, 0, "")
		}
		pdf.Ln(rowHeight)
		pdf.SetFont("Arial", "", tableFontSize)
	}

	pdf.AddPage()
	printTableHeader()
	for n, row := range rows {
		pdf.SetX(tableX)
		for i, datum := range row {
			pdf.CellFormat(colWidths[i], rowHeight, fitCell(pdf, tr(datum), colWidths[i]-extraMargin), "1", 0, "", false, 0, "")
		}
		pdf.Ln(rowHeight)
		if n < len(notes) && notes[n] != "" {
			pdf.SetX(tableX)
			pdf.SetFont("Arial", "I", tableFontSize)
			pdf.MultiCell(tableWidth, rowHeight-1.5, tr(notes[n]), "1", "L", false)
			pdf.SetFont("Arial", "", tableFontSize)
		}
		if pdf.GetY() > (297-40) && n < len(rows)-1 { // A4 height is 297mm
			pdf.AddPage()
			printTableHeader()
		}
	}
}

// reportPDFBytes renders the PDF.
func reportPDFBytes(pdf *gofpdf.Fpdf) ([]byte, error) {
	var buf bytes.Buffer
	if err := pdf.Output(&buf); err != nil {
		return nil, fmt.Errorf("failed to create PDF: %w", err)
	}
	return buf.Bytes(), nil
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
			serverError(w, r, err)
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
			serverError(w, r, err)
			return
		}
		defer rows.Close()

		var groups []models.MaterialGroup
		for rows.Next() {
			var group models.MaterialGroup
			if err := rows.Scan(&group.ID, &group.Name, &group.CreatedAt, &group.OrganizationID); err != nil {
				serverError(w, r, err)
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
			serverError(w, r, err)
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
			serverError(w, r, err)
			return
		}

		rowsAffected, err := result.RowsAffected()
		if err != nil {
			serverError(w, r, err)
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
			serverError(w, r, err)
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
			serverError(w, r, err)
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
			serverError(w, r, err)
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
			serverError(w, r, err)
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
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		// Remove material from group
		result, err := tx.ExecContext(r.Context(),
			`DELETE FROM material_group_members WHERE material_id = $1 AND group_id = $2 AND organization_id = $3`,
			materialID, groupID, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}

		rowsAffected, err := result.RowsAffected()
		if err != nil {
			serverError(w, r, err)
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
			serverError(w, r, err)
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
				serverError(w, r, err)
				return
			}
		}

		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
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
			serverError(w, r, err)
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
					serverError(w, r, err)
					return
				}

				// Now update the rest
				_, err = tx.ExecContext(r.Context(),
					`UPDATE material_group_members SET group_id = $1 WHERE group_id = $2 AND organization_id = $3`,
					req.TargetGroupID, req.SourceGroupID, organizationID)
				if err != nil {
					serverError(w, r, err)
					return
				}
			} else {
				serverError(w, r, err)
				return
			}
		}

		// Delete source group
		_, err = tx.ExecContext(r.Context(), `DELETE FROM material_groups WHERE id = $1 AND organization_id = $2`, req.SourceGroupID, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}

		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}

		w.WriteHeader(http.StatusOK)
	}
}
