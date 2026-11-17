package handlers

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strconv"

	"github.com/RackLog/racklog/backend/catalog"
	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/validation"

	"github.com/go-chi/chi/v5"
)

const materialTypeColumns = `id, name, check_interval_days, organization_id,
	manufacturer, model, part_number, category, standards, material,
	lifespan_years, weight_g, strength_kn, max_load_kg, manual_url, product_url, catalog_key`

type rowScanner interface {
	Scan(dest ...any) error
}

func scanMaterialType(row rowScanner) (models.MaterialType, error) {
	var mt models.MaterialType
	var interval, lifespan sql.NullInt32
	var weight, strength, maxLoad sql.NullFloat64
	err := row.Scan(&mt.ID, &mt.Name, &interval, &mt.OrganizationID,
		&mt.Manufacturer, &mt.Model, &mt.PartNumber, &mt.Category, &mt.Standards, &mt.Material,
		&lifespan, &weight, &strength, &maxLoad, &mt.ManualURL, &mt.ProductURL, &mt.CatalogKey)
	if err != nil {
		return mt, err
	}
	if interval.Valid {
		v := int(interval.Int32)
		mt.CheckIntervalDays = &v
	}
	if lifespan.Valid {
		v := int(lifespan.Int32)
		mt.LifespanYears = &v
	}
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
	return req, true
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
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		defer rows.Close()

		var types []models.MaterialType
		for rows.Next() {
			mt, err := scanMaterialType(rows)
			if err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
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
		req, ok := decodeMaterialType(w, r)
		if !ok {
			return
		}

		mt, err := scanMaterialType(db.QueryRow(`
			INSERT INTO material_type (organization_id, name, check_interval_days,
				manufacturer, model, part_number, category, standards, material,
				lifespan_years, weight_g, strength_kn, max_load_kg, manual_url, product_url, catalog_key)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
			RETURNING `+materialTypeColumns,
			append([]any{organizationID}, materialTypeArgs(req)...)...))
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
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

		_, err := db.Exec(`
			UPDATE material_type SET name = $3, check_interval_days = $4,
				manufacturer = $5, model = $6, part_number = $7, category = $8, standards = $9, material = $10,
				lifespan_years = $11, weight_g = $12, strength_kn = $13, max_load_kg = $14,
				manual_url = $15, product_url = $16, catalog_key = $17
			WHERE id = $1 AND organization_id = $2`,
			append([]any{id, organizationID}, materialTypeArgs(req)...)...)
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
