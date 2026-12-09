package main

import (
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/RackLog/racklog/backend/models"
)

// datedPart is a part of a type request as the app sends it since parts
// have lifespans: always with lifespan_years, 0 for none.
type datedPart struct {
	ID            int    `json:"id,omitempty"`
	Name          string `json:"name"`
	LifespanYears int    `json:"lifespan_years"`
}

func lifespanOf(p models.MaterialTypePart) string {
	if p.LifespanYears == nil {
		return p.Name + "=-"
	}
	return p.Name + "=" + strconv.Itoa(*p.LifespanYears)
}

func lifespansOf(parts []models.MaterialTypePart) []string {
	got := []string{}
	for _, p := range parts {
		got = append(got, lifespanOf(p))
	}
	return got
}

// A type counts its lifespan from production or from first use, and its
// parts have lifespans of their own. A client that does not know these
// fields keeps them when it saves the type.
func TestLifespansOfTypesAndParts(t *testing.T) {
	var mt models.MaterialType
	wantStatus(t, "create type with lifespans", http.StatusOK, call(t, http.MethodPost, "/material-types", map[string]any{
		"name": "Lifespan type", "lifespan_years": 10, "lifespan_from": "first_use",
		"parts": []datedPart{{Name: "Nocke", LifespanYears: 5}, {Name: "Feder"}},
	}, &mt))
	if mt.LifespanFrom != "first_use" || !slices.Equal(lifespansOf(mt.Parts), []string{"Nocke=5", "Feder=-"}) {
		t.Fatalf("created: got %q and %v", mt.LifespanFrom, lifespansOf(mt.Parts))
	}
	if listed := typeByID(t, mt.ID); listed.LifespanFrom != "first_use" || !slices.Equal(lifespansOf(listed.Parts), []string{"Nocke=5", "Feder=-"}) {
		t.Errorf("listed: got %q and %v", listed.LifespanFrom, lifespansOf(listed.Parts))
	}
	cam, spring := mt.Parts[0], mt.Parts[1]

	if plain := typeByID(t, createType(t, "Lifespan default type", 365).ID); plain.LifespanFrom != "production" {
		t.Errorf("a type counts from production unless told otherwise, got %q", plain.LifespanFrom)
	}

	refused := []struct {
		what string
		body map[string]any
	}{
		{"unknown basis", map[string]any{"name": "Lifespan refused 1", "lifespan_from": "purchase"}},
		{"part lifespan too long", map[string]any{"name": "Lifespan refused 2", "parts": []datedPart{{Name: "Nocke", LifespanYears: 101}}}},
		{"negative part lifespan", map[string]any{"name": "Lifespan refused 3", "parts": []datedPart{{Name: "Nocke", LifespanYears: -1}}}},
	}
	for _, c := range refused {
		wantStatus(t, c.what, http.StatusBadRequest, call(t, http.MethodPost, "/material-types", c.body, nil))
	}

	// An older app sends neither lifespan_from nor the parts' lifespans.
	path := "/material-types/" + strconv.Itoa(mt.ID)
	wantStatus(t, "save as an older app", http.StatusOK, call(t, http.MethodPut, path, map[string]any{
		"name": "Lifespan type", "lifespan_years": 10,
		"parts": []part{{ID: cam.ID, Name: "Klemmnocke"}, {ID: spring.ID, Name: "Feder"}, {Name: "Hebel"}},
	}, nil))
	if got := typeByID(t, mt.ID); got.LifespanFrom != "first_use" ||
		!slices.Equal(lifespansOf(got.Parts), []string{"Klemmnocke=5", "Feder=-", "Hebel=-"}) {
		t.Errorf("an older app must not remove lifespans, got %q and %v", got.LifespanFrom, lifespansOf(got.Parts))
	}

	// The app sends 0 to remove a part's lifespan.
	lever := typeByID(t, mt.ID).Parts[2]
	wantStatus(t, "change lifespans", http.StatusOK, call(t, http.MethodPut, path, map[string]any{
		"name": "Lifespan type", "lifespan_years": 10, "lifespan_from": "production",
		"parts": []datedPart{{ID: cam.ID, Name: "Klemmnocke"}, {ID: spring.ID, Name: "Feder", LifespanYears: 3}, {ID: lever.ID, Name: "Hebel", LifespanYears: 7}},
	}, nil))
	if got := typeByID(t, mt.ID); got.LifespanFrom != "production" ||
		!slices.Equal(lifespansOf(got.Parts), []string{"Klemmnocke=-", "Feder=3", "Hebel=7"}) {
		t.Errorf("changed: got %q and %v", got.LifespanFrom, lifespansOf(got.Parts))
	}
}

// replacedOf describes the replaced parts of a check: name, part ID or "-"
// for none, and the production month.
func replacedOf(parts []models.ReplacedPart, ids map[int]string) []string {
	got := []string{}
	for _, p := range parts {
		id := "-"
		if p.PartID != nil {
			id = ids[*p.PartID]
		}
		got = append(got, p.Name+"/"+id+"/"+p.ProductionDate)
	}
	return got
}

// A repair records the production month of each new part. The months stay
// with their parts when the request lists them in another order, twice, or
// names a part that was removed from the type.
func TestRepairRecordsProductionMonthsOfParts(t *testing.T) {
	mt := createTypeWithParts(t, "Dated parts type", "Nocke", "Bremshebel", "Feder")
	cam, lever, spring := mt.Parts[0], mt.Parts[1], mt.Parts[2]
	ids := map[int]string{cam.ID: "cam", lever.ID: "lever", spring.ID: "spring"}
	material := createMaterial(t, "DATED-PARTS-0001", mt.ID, "2025-01-10")
	path := fmt.Sprintf("/materials/%d/checks", material.ID)

	repair := func(parts []int, names, dates []string) map[string]any {
		body := map[string]any{"result": "Passed", "repair": true, "parts": parts}
		if names != nil {
			body["part_names"] = names
		}
		if dates != nil {
			body["part_production_dates"] = dates
		}
		return body
	}
	refused := []struct {
		what string
		body map[string]any
	}{
		{"fewer months than parts", repair([]int{cam.ID, spring.ID}, nil, []string{"2025-03"})},
		{"month 13", repair([]int{cam.ID}, nil, []string{"2025-13"})},
		{"a day", repair([]int{cam.ID}, nil, []string{"2025-03-01"})},
		{"German month", repair([]int{cam.ID}, nil, []string{"03/2025"})},
	}
	for _, c := range refused {
		wantStatus(t, c.what, http.StatusBadRequest, call(t, http.MethodPost, path, c.body, nil))
	}
	if n := len(getMaterial(t, material.ID).Checks); n != 1 {
		t.Fatalf("refused repairs must store nothing, got %d checks", n)
	}

	// The lever leaves the type while a repair that replaced it waits on a device.
	wantStatus(t, "remove the lever", http.StatusOK, call(t, http.MethodPut, "/material-types/"+strconv.Itoa(mt.ID),
		map[string]any{"name": "Dated parts type", "parts": []part{{ID: cam.ID, Name: "Nocke"}, {ID: spring.ID, Name: "Feder"}}}, nil))
	// An older app sends no months.
	wantStatus(t, "repair without months", http.StatusCreated, call(t, http.MethodPost, path, repair([]int{cam.ID}, nil, nil), nil))
	wantStatus(t, "repair with months", http.StatusCreated, call(t, http.MethodPost, path, repair(
		[]int{spring.ID, lever.ID, cam.ID, spring.ID},
		[]string{"Feder", "Bremshebel", "Nocke", "Feder"},
		[]string{"", "2024-11", "2025-03", "2025-02"},
	), nil))

	detail := getMaterial(t, material.ID)
	if len(detail.Checks) != 3 {
		t.Fatalf("want 3 checks, got %d", len(detail.Checks))
	}
	// Newest first: the repair with months, then the one without.
	if got := replacedOf(detail.Checks[1].ReplacedParts, ids); !slices.Equal(got, []string{"Nocke/cam/"}) {
		t.Errorf("repair without months: got %v", got)
	}
	dated := detail.Checks[0]
	if got := replacedOf(dated.ReplacedParts, ids); !slices.Equal(got, []string{"Nocke/cam/2025-03", "Feder/spring/2025-02", "Bremshebel/-/2024-11"}) {
		t.Errorf("repair with months: got %v", got)
	}
	if !slices.Equal(dated.Parts, []string{"Nocke", "Feder", "Bremshebel"}) {
		t.Errorf("the names stay as before, got %v", dated.Parts)
	}

	// The report names the months with the parts of the latest inspection.
	today := time.Now().UTC().Format("2006-01-02")
	rec := send(http.MethodGet, "/export/pdf?start_date="+today+"&end_date="+today+"&title=Test", testToken, testOrganization, nil)
	wantStatus(t, "report", http.StatusOK, rec.Code)
	if text := pdfText(t, rec.Body.Bytes()); !strings.Contains(text, `Nocke \(Herst. 03/2025\)`) {
		t.Error(`want "Nocke (Herst. 03/2025)" in the report`)
	}
}

// Gear has an optional day of first use, which an older app keeps when it
// saves the gear without knowing the field.
func TestFirstUseDate(t *testing.T) {
	mt := createType(t, "First use type", 365)
	var created models.MaterialDetail
	wantStatus(t, "create with first use", http.StatusCreated, call(t, http.MethodPost, "/materials", map[string]any{
		"tag_id": "FIRST-USE-0001", "material_type_id": mt.ID, "first_use_date": "2024-04-15",
	}, &created))
	if created.FirstUseDate != "2024-04-15" {
		t.Fatalf("created: want first use 2024-04-15, got %q", created.FirstUseDate)
	}
	var list []models.MaterialSummary
	wantStatus(t, "list", http.StatusOK, call(t, http.MethodGet, "/materials?q=FIRST-USE-0001", nil, &list))
	if len(list) != 1 || list[0].FirstUseDate != "2024-04-15" {
		t.Errorf("listed: got %+v", list)
	}

	for _, bad := range []string{"15.04.2024", "2024-04", "2024-02-30"} {
		wantStatus(t, "create with first use "+bad, http.StatusBadRequest, call(t, http.MethodPost, "/materials", map[string]any{
			"tag_id": "FIRST-USE-0002", "material_type_id": mt.ID, "first_use_date": bad,
		}, nil))
		wantStatus(t, "update with first use "+bad, http.StatusBadRequest, call(t, http.MethodPut, fmt.Sprintf("/materials/%d", created.ID),
			map[string]any{"material_type_id": mt.ID, "first_use_date": bad}, nil))
	}

	path := fmt.Sprintf("/materials/%d", created.ID)
	wantStatus(t, "save as an older app", http.StatusOK, call(t, http.MethodPut, path,
		map[string]any{"material_type_id": mt.ID, "alt_name": "Ohne Feld"}, nil))
	if got := getMaterial(t, created.ID); got.FirstUseDate != "2024-04-15" || got.AltName != "Ohne Feld" {
		t.Errorf("an older app must keep the first use, got %q (%q)", got.FirstUseDate, got.AltName)
	}
	wantStatus(t, "change", http.StatusOK, call(t, http.MethodPut, path,
		map[string]any{"material_type_id": mt.ID, "first_use_date": "2024-05-01"}, nil))
	if got := getMaterial(t, created.ID); got.FirstUseDate != "2024-05-01" {
		t.Errorf("changed: got %q", got.FirstUseDate)
	}
	wantStatus(t, "remove", http.StatusOK, call(t, http.MethodPut, path,
		map[string]any{"material_type_id": mt.ID, "first_use_date": ""}, nil))
	if got := getMaterial(t, created.ID); got.FirstUseDate != "" {
		t.Errorf("removed: got %q", got.FirstUseDate)
	}
}
