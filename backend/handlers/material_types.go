package handlers

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/RackLog/racklog/backend/catalog"
	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/validation"

	"github.com/go-chi/chi/v5"
	"github.com/lib/pq"
)

const materialTypeColumns = `id, name, check_interval_days, organization_id,
	manufacturer, model, part_number, category, standards, material,
	lifespan_years, weight_g, strength_kn, max_load_kg, manual_url, product_url, catalog_key, lifespan_from`

type rowScanner interface {
	Scan(dest ...any) error
}

func scanMaterialType(row rowScanner) (models.MaterialType, error) {
	var mt models.MaterialType
	var interval sql.NullInt32
	var lifespan sql.NullInt64
	var weight, strength, maxLoad sql.NullFloat64
	err := row.Scan(&mt.ID, &mt.Name, &interval, &mt.OrganizationID,
		&mt.Manufacturer, &mt.Model, &mt.PartNumber, &mt.Category, &mt.Standards, &mt.Material,
		&lifespan, &weight, &strength, &maxLoad, &mt.ManualURL, &mt.ProductURL, &mt.CatalogKey, &mt.LifespanFrom)
	if err != nil {
		return mt, err
	}
	if interval.Valid {
		v := int(interval.Int32)
		mt.CheckIntervalDays = &v
	}
	mt.LifespanYears = nullIntPtr(lifespan)
	if weight.Valid {
		mt.WeightG = &weight.Float64
	}
	if strength.Valid {
		mt.StrengthKN = &strength.Float64
	}
	if maxLoad.Valid {
		mt.MaxLoadKG = &maxLoad.Float64
	}
	return mt, nil
}

// materialTypeArgs lists the request's values in the order of the columns
// after organization_id.
func materialTypeArgs(req validation.MaterialTypeRequest) []any {
	return []any{
		req.Name, req.CheckIntervalDays,
		req.Manufacturer, req.Model, req.PartNumber, req.Category, req.Standards, req.Material,
		req.LifespanYears, req.WeightG, req.StrengthKN, req.MaxLoadKG, req.ManualURL, req.ProductURL, req.CatalogKey,
	}
}

// lifespanFromArg is the request's lifespan_from as a query argument: nil
// when it is absent or empty, for the column's default or its current value.
func lifespanFromArg(req validation.MaterialTypeRequest) any {
	if req.LifespanFrom == nil || *req.LifespanFrom == "" {
		return nil
	}
	return *req.LifespanFrom
}

// decodeMaterialType reads and checks the body. It answers the request itself
// when the body is not acceptable.
func decodeMaterialType(w http.ResponseWriter, r *http.Request) (validation.MaterialTypeRequest, bool) {
	var req validation.MaterialTypeRequest
	if err := validation.DecodeAndValidate(r, &req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return req, false
	}
	if req.CatalogKey != "" {
		if _, ok := catalog.Get(req.CatalogKey); !ok {
			http.Error(w, "unknown catalog_key", http.StatusBadRequest)
			return req, false
		}
	}
	if msg := normalizeParts(req.Parts); msg != "" {
		http.Error(w, msg, http.StatusBadRequest)
		return req, false
	}
	return req, true
}

// normalizeParts trims the names of the parts in place and checks that each
// name and each ID is there only once. Names are compared with case ignored.
// It returns what is wrong, or "".
func normalizeParts(parts []validation.MaterialTypePartRequest) string {
	names := make(map[string]bool, len(parts))
	ids := make(map[int]bool, len(parts))
	for i := range parts {
		name := strings.TrimSpace(parts[i].Name)
		if name == "" {
			return "a part needs a name"
		}
		key := strings.ToLower(name)
		if names[key] {
			return "two parts are named " + name
		}
		names[key] = true
		parts[i].Name = name
		if id := parts[i].ID; id != 0 {
			if ids[id] {
				return "a part is listed twice"
			}
			ids[id] = true
		}
	}
	return ""
}

// partsOfTypes returns the spare parts of all types of the organization by
// type, each in the order of its list.
func partsOfTypes(ctx context.Context, db *sql.DB, organizationID int) (map[int][]models.MaterialTypePart, error) {
	rows, err := db.QueryContext(ctx, `SELECT id, material_type_id, name, lifespan_years FROM material_type_parts
		WHERE organization_id = $1 ORDER BY material_type_id, position, id`, organizationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	parts := make(map[int][]models.MaterialTypePart)
	for rows.Next() {
		var part models.MaterialTypePart
		var typeID int
		var lifespan sql.NullInt64
		if err := rows.Scan(&part.ID, &typeID, &part.Name, &lifespan); err != nil {
			return nil, err
		}
		part.LifespanYears = nullIntPtr(lifespan)
		parts[typeID] = append(parts[typeID], part)
	}
	return parts, rows.Err()
}

// errForeignPart is returned by replacePartsTx for a part ID that is not one
// of the type's parts.
var errForeignPart = errors.New("unknown part")

// replacePartsTx makes parts the spare parts of the type: listed IDs are
// renamed and moved, parts that are not listed any more are deleted, and
// entries without an ID are added. A listed part without a lifespan keeps
// its own, so a client that does not know lifespans does not remove them.
// The type must belong to the organization. Inspections keep the names of
// deleted parts. It returns the parts as stored.
func replacePartsTx(ctx context.Context, tx *sql.Tx, typeID, organizationID int, parts []validation.MaterialTypePartRequest) ([]models.MaterialTypePart, error) {
	rows, err := tx.QueryContext(ctx, `SELECT id FROM material_type_parts
		WHERE material_type_id = $1 AND organization_id = $2 FOR UPDATE`, typeID, organizationID)
	if err != nil {
		return nil, err
	}
	existing := make(map[int]bool)
	for rows.Next() {
		var id int
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		existing[id] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	keep := []int{}
	for _, part := range parts {
		if part.ID == 0 {
			continue
		}
		if !existing[part.ID] {
			return nil, errForeignPart
		}
		keep = append(keep, part.ID)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM material_type_parts
		WHERE material_type_id = $1 AND organization_id = $2 AND NOT (id = ANY($3))`,
		typeID, organizationID, pq.Array(keep)); err != nil {
		return nil, err
	}

	stored := make([]models.MaterialTypePart, 0, len(parts))
	for position, part := range parts {
		id := part.ID
		// 0 is no lifespan, like an absent one on a new part.
		var lifespan sql.NullInt64
		switch {
		case id == 0:
			err = tx.QueryRowContext(ctx, `INSERT INTO material_type_parts (organization_id, material_type_id, name, position, lifespan_years)
				VALUES ($1, $2, $3, $4, NULLIF($5, 0)) RETURNING id, lifespan_years`,
				organizationID, typeID, part.Name, position, ptrOr(part.LifespanYears, 0)).Scan(&id, &lifespan)
		case part.LifespanYears == nil:
			err = tx.QueryRowContext(ctx, `UPDATE material_type_parts SET name = $1, position = $2
				WHERE id = $3 AND material_type_id = $4 AND organization_id = $5 RETURNING lifespan_years`,
				part.Name, position, id, typeID, organizationID).Scan(&lifespan)
		default:
			err = tx.QueryRowContext(ctx, `UPDATE material_type_parts SET name = $1, position = $2, lifespan_years = NULLIF($6, 0)
				WHERE id = $3 AND material_type_id = $4 AND organization_id = $5 RETURNING lifespan_years`,
				part.Name, position, id, typeID, organizationID, *part.LifespanYears).Scan(&lifespan)
		}
		if err != nil {
			return nil, err
		}
		stored = append(stored, models.MaterialTypePart{ID: id, Name: part.Name, LifespanYears: nullIntPtr(lifespan)})
	}
	return stored, nil
}

// GetCatalog returns the public product catalog. It is the same for every
// organization.
func GetCatalog() http.HandlerFunc {
	body, err := json.Marshal(catalog.All())
	if err != nil {
		panic(err)
	}
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, max-age=3600")
		w.Write(body)
	}
}

func GetMaterialTypes(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		rows, err := db.Query("SELECT "+materialTypeColumns+" FROM material_type WHERE organization_id = $1 ORDER BY name", organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer rows.Close()

		var types []models.MaterialType
		for rows.Next() {
			mt, err := scanMaterialType(rows)
			if err != nil {
				serverError(w, r, err)
				return
			}
			types = append(types, mt)
		}
		if err := rows.Err(); err != nil {
			serverError(w, r, err)
			return
		}
		rows.Close()

		parts, err := partsOfTypes(r.Context(), db, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		for i := range types {
			types[i].Parts = parts[types[i].ID]
			if types[i].Parts == nil {
				types[i].Parts = []models.MaterialTypePart{}
			}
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
		req, ok := decodeMaterialType(w, r)
		if !ok {
			return
		}
		for _, part := range req.Parts {
			if part.ID != 0 {
				http.Error(w, "a new type has no parts yet", http.StatusBadRequest)
				return
			}
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		mt, err := scanMaterialType(tx.QueryRowContext(r.Context(), `
			INSERT INTO material_type (organization_id, name, check_interval_days,
				manufacturer, model, part_number, category, standards, material,
				lifespan_years, weight_g, strength_kn, max_load_kg, manual_url, product_url, catalog_key, lifespan_from)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, COALESCE($17, 'production'))
			RETURNING `+materialTypeColumns,
			append(append([]any{organizationID}, materialTypeArgs(req)...), lifespanFromArg(req))...))
		if err != nil {
			serverError(w, r, err)
			return
		}
		if mt.Parts, err = replacePartsTx(r.Context(), tx, mt.ID, organizationID, req.Parts); err != nil {
			serverError(w, r, err)
			return
		}
		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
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
		req, ok := decodeMaterialType(w, r)
		if !ok {
			return
		}

		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		// Updating the type first also locks it, so two saves of its parts
		// cannot interleave.
		result, err := tx.ExecContext(r.Context(), `
			UPDATE material_type SET name = $3, check_interval_days = $4,
				manufacturer = $5, model = $6, part_number = $7, category = $8, standards = $9, material = $10,
				lifespan_years = $11, weight_g = $12, strength_kn = $13, max_load_kg = $14,
				manual_url = $15, product_url = $16, catalog_key = $17,
				lifespan_from = COALESCE($18, lifespan_from)
			WHERE id = $1 AND organization_id = $2`,
			append(append([]any{id, organizationID}, materialTypeArgs(req)...), lifespanFromArg(req))...)
		if err != nil {
			serverError(w, r, err)
			return
		}
		if n, err := result.RowsAffected(); err != nil {
			serverError(w, r, err)
			return
		} else if n == 0 {
			http.Error(w, "material type not found", http.StatusNotFound)
			return
		}

		// Without a list the parts stay as they are.
		if req.Parts != nil {
			if _, err := replacePartsTx(r.Context(), tx, id, organizationID, req.Parts); err != nil {
				if errors.Is(err, errForeignPart) {
					http.Error(w, "a part does not belong to this type", http.StatusBadRequest)
					return
				}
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
			serverError(w, r, err)
			return
		}
		w.WriteHeader(http.StatusOK)
	}
}

// ptrOr is the value p points to, or fallback when p is nil.
func ptrOr[T any](p *T, fallback T) T {
	if p == nil {
		return fallback
	}
	return *p
}
