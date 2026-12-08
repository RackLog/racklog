package main

import (
	"bytes"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/RackLog/racklog/backend/models"
)

// part is an entry of the parts list of a material type request.
type part struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
}

// createTypeWithParts creates a material type with the named parts in the
// test organization.
func createTypeWithParts(t *testing.T, name string, parts ...string) models.MaterialType {
	t.Helper()
	list := []part{}
	for _, p := range parts {
		list = append(list, part{Name: p})
	}
	var created models.MaterialType
	wantStatus(t, "create type with parts", http.StatusOK, call(t, http.MethodPost, "/material-types",
		map[string]any{"name": name, "check_interval_days": 365, "parts": list}, &created))
	return created
}

// typeByID lists the material types of the test organization and returns one.
func typeByID(t *testing.T, id int) models.MaterialType {
	t.Helper()
	var types []models.MaterialType
	wantStatus(t, "list types", http.StatusOK, call(t, http.MethodGet, "/material-types", nil, &types))
	for _, mt := range types {
		if mt.ID == id {
			return mt
		}
	}
	t.Fatalf("type %d is missing from the list", id)
	return models.MaterialType{}
}

func partNames(parts []models.MaterialTypePart) []string {
	names := []string{}
	for _, p := range parts {
		names = append(names, p.Name)
	}
	return names
}

func countRows(t *testing.T, query string, args ...any) int {
	t.Helper()
	var n int
	if err := testDB.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestMaterialTypeParts(t *testing.T) {
	mt := createTypeWithParts(t, "Parts type", " Nocke ", "Bremshebel", "Feder")
	if got := partNames(mt.Parts); !slices.Equal(got, []string{"Nocke", "Bremshebel", "Feder"}) {
		t.Fatalf("created parts: got %v", got)
	}
	for _, p := range mt.Parts {
		if p.ID == 0 {
			t.Fatalf("a created part has no ID: %+v", mt.Parts)
		}
	}
	if got := typeByID(t, mt.ID); !slices.Equal(got.Parts, mt.Parts) {
		t.Errorf("listed parts %v, want %v", got.Parts, mt.Parts)
	}

	plain := createType(t, "Type without parts", 365)
	if plain.Parts == nil || len(plain.Parts) != 0 {
		t.Errorf("a type without parts should have an empty list, got %#v", plain.Parts)
	}
	if got := typeByID(t, plain.ID); got.Parts == nil || len(got.Parts) != 0 {
		t.Errorf("a listed type without parts should have an empty list, got %#v", got.Parts)
	}

	path := "/material-types/" + strconv.Itoa(mt.ID)
	cam, lever, spring := mt.Parts[0], mt.Parts[1], mt.Parts[2]

	// Without a list the parts stay.
	wantStatus(t, "update without parts", http.StatusOK, call(t, http.MethodPut, path, map[string]any{"name": "Parts type", "check_interval_days": 180}, nil))
	if got := typeByID(t, mt.ID); !slices.Equal(got.Parts, mt.Parts) {
		t.Errorf("an update without parts changed them: %v", got.Parts)
	}
	wantStatus(t, "update with null parts", http.StatusOK, call(t, http.MethodPut, path, map[string]any{"name": "Parts type", "parts": nil}, nil))
	if got := typeByID(t, mt.ID); !slices.Equal(got.Parts, mt.Parts) {
		t.Errorf("an update with null parts changed them: %v", got.Parts)
	}

	// Rename, move, delete and add in one save; two parts swap names.
	wantStatus(t, "replace parts", http.StatusOK, call(t, http.MethodPut, path, map[string]any{"name": "Parts type", "parts": []part{
		{ID: spring.ID, Name: "Bremshebel"},
		{ID: lever.ID, Name: "Feder "},
		{Name: "Seilführung"},
	}}, nil))
	got := typeByID(t, mt.ID).Parts
	if !slices.Equal(partNames(got), []string{"Bremshebel", "Feder", "Seilführung"}) || got[0].ID != spring.ID || got[1].ID != lever.ID || got[2].ID == 0 {
		t.Fatalf("replaced parts: got %+v", got)
	}
	if n := countRows(t, `SELECT COUNT(*) FROM material_type_parts WHERE id = $1`, cam.ID); n != 0 {
		t.Error("the part left out of the list was not deleted")
	}

	// Refused saves change nothing.
	refused := []struct {
		what  string
		parts []part
	}{
		{"same name twice", []part{{ID: spring.ID, Name: "Feder"}, {ID: lever.ID, Name: "feder"}}},
		{"empty name", []part{{Name: "   "}}},
		{"deleted part", []part{{ID: cam.ID, Name: "Nocke"}}},
		{"part of another type", []part{{ID: spring.ID, Name: "Bremshebel"}, {ID: createTypeWithParts(t, "Other parts type", "Fremdteil").Parts[0].ID, Name: "Fremdteil"}}},
		{"same part twice", []part{{ID: spring.ID, Name: "A"}, {ID: spring.ID, Name: "B"}}},
	}
	for _, c := range refused {
		wantStatus(t, c.what, http.StatusBadRequest, call(t, http.MethodPut, path, map[string]any{"name": "Parts type", "parts": c.parts}, nil))
	}
	if after := typeByID(t, mt.ID).Parts; !slices.Equal(after, got) {
		t.Errorf("a refused save changed the parts: %+v", after)
	}
	wantStatus(t, "new type with a part ID", http.StatusBadRequest, call(t, http.MethodPost, "/material-types",
		map[string]any{"name": "Type with stolen part", "parts": []part{{ID: spring.ID, Name: "Bremshebel"}}}, nil))
	wantStatus(t, "new type with the same name twice", http.StatusBadRequest, call(t, http.MethodPost, "/material-types",
		map[string]any{"name": "Type with twins", "parts": []part{{Name: "Nocke"}, {Name: "NOCKE"}}}, nil))

	// An empty list removes all parts.
	wantStatus(t, "remove all parts", http.StatusOK, call(t, http.MethodPut, path, map[string]any{"name": "Parts type", "parts": []part{}}, nil))
	if after := typeByID(t, mt.ID).Parts; len(after) != 0 {
		t.Errorf("an empty list should remove all parts, got %+v", after)
	}
}

func TestForeignMaterialTypePartsAreRefused(t *testing.T) {
	own := createTypeWithParts(t, "Own parts type", "Nocke")

	strangerToken, strangerOrganization := mustRegister(uniqueEmail("parts-stranger"), "Parts stranger organization")
	var foreign models.MaterialType
	wantStatus(t, "create foreign type", http.StatusOK, callAs(t, strangerToken, strangerOrganization, http.MethodPost, "/material-types",
		map[string]any{"name": "Foreign parts type", "parts": []part{{Name: "Geheim"}}}, &foreign))

	// The stranger cannot add parts to the own type, nor take its parts.
	ownPath := "/material-types/" + strconv.Itoa(own.ID)
	wantStatus(t, "update a foreign type", http.StatusNotFound, callAs(t, strangerToken, strangerOrganization, http.MethodPut, ownPath,
		map[string]any{"name": "Hijacked", "parts": []part{{Name: "Untergeschoben"}}}, nil))
	if n := countRows(t, `SELECT COUNT(*) FROM material_type_parts WHERE material_type_id = $1`, own.ID); n != 1 {
		t.Errorf("the own type has %d parts, want 1", n)
	}
	if got := typeByID(t, own.ID); got.Name != "Own parts type" {
		t.Errorf("a foreign update renamed the type to %q", got.Name)
	}
	wantStatus(t, "take a foreign part", http.StatusBadRequest, callAs(t, strangerToken, strangerOrganization, http.MethodPut,
		"/material-types/"+strconv.Itoa(foreign.ID), map[string]any{"name": "Foreign parts type", "parts": []part{{ID: own.Parts[0].ID, Name: "Nocke"}}}, nil))

	var types []models.MaterialType
	wantStatus(t, "list foreign types", http.StatusOK, callAs(t, strangerToken, strangerOrganization, http.MethodGet, "/material-types", nil, &types))
	for _, mt := range types {
		for _, p := range mt.Parts {
			if p.ID == own.Parts[0].ID {
				t.Errorf("another organization sees the part %+v", p)
			}
		}
	}

	// A repair cannot name the stranger's part.
	material := createMaterial(t, "PARTS-FOREIGN-0001", own.ID, "2025-01-10")
	path := fmt.Sprintf("/materials/%d/checks", material.ID)
	wantStatus(t, "repair with a foreign part", http.StatusBadRequest, call(t, http.MethodPost, path,
		map[string]any{"result": "Passed", "repair": true, "parts": []int{foreign.Parts[0].ID}}, nil))
	if detail := getMaterial(t, material.ID); len(detail.Checks) != 1 {
		t.Errorf("a refused repair was stored: %d checks", len(detail.Checks))
	}
}

func TestRepairWithParts(t *testing.T) {
	mt := createTypeWithParts(t, "Repair parts type", "Nocke", "Bremshebel", "Feder")
	cam, lever, spring := mt.Parts[0], mt.Parts[1], mt.Parts[2]
	other := createTypeWithParts(t, "Repair other type", "Karabiner")
	material := createMaterial(t, "PARTS-REPAIR-0001", mt.ID, "2025-01-10")
	path := fmt.Sprintf("/materials/%d/checks", material.ID)

	wantStatus(t, "discard", http.StatusCreated, call(t, http.MethodPost, path, map[string]any{"result": "Discarded", "note": "Nocke verschlissen"}, nil))

	refused := []struct {
		what  string
		check map[string]any
	}{
		{"parts without a repair", map[string]any{"result": "Passed", "note": "x", "parts": []int{cam.ID}}},
		{"part of another type", map[string]any{"result": "Passed", "repair": true, "parts": []int{other.Parts[0].ID}}},
		{"unknown part", map[string]any{"result": "Passed", "repair": true, "parts": []int{cam.ID, -1}}},
		{"repair without note and parts", map[string]any{"result": "Passed", "repair": true, "parts": []int{}}},
		{"parts as text", map[string]any{"result": "Passed", "repair": true, "parts": []string{"Nocke"}}},
	}
	for _, c := range refused {
		wantStatus(t, c.what, http.StatusBadRequest, call(t, http.MethodPost, path, c.check, nil))
	}
	if detail := getMaterial(t, material.ID); detail.Active || len(detail.Checks) != 2 {
		t.Fatalf("refused repairs must change nothing, got active=%v and %d checks", detail.Active, len(detail.Checks))
	}

	// No note needed with a part; the same part twice counts once, and the
	// parts come in the order of the type's list.
	clientID := "5f1c2a7e-8b3d-4e6f-9a0b-1c2d3e4f5a6b"
	repair := map[string]any{"result": "Passed", "repair": true, "parts": []int{spring.ID, cam.ID, spring.ID}, "client_id": clientID}
	var first, second struct {
		ID int `json:"id"`
	}
	wantStatus(t, "repair with parts", http.StatusCreated, call(t, http.MethodPost, path, repair, &first))
	wantStatus(t, "same repair again", http.StatusOK, call(t, http.MethodPost, path, repair, &second))
	if first.ID == 0 || first.ID != second.ID {
		t.Errorf("both attempts should name the same check, got %d and %d", first.ID, second.ID)
	}
	if n := countRows(t, `SELECT COUNT(*) FROM check_parts WHERE check_id = $1`, first.ID); n != 2 {
		t.Errorf("want 2 replaced parts stored, got %d", n)
	}

	detail := getMaterial(t, material.ID)
	if !detail.Active || len(detail.Checks) != 3 {
		t.Fatalf("want active gear with 3 checks, got active=%v and %d checks", detail.Active, len(detail.Checks))
	}
	if c := detail.Checks[0]; !c.Repair || c.Note != "" || !slices.Equal(c.Parts, []string{"Nocke", "Feder"}) {
		t.Errorf("want the repair with its parts, got %+v", c)
	}
	if c := detail.Checks[1]; len(c.Parts) != 0 {
		t.Errorf("the discard has no parts, got %v", c.Parts)
	}

	// A repair with a note and a part; the report shows both.
	wantStatus(t, "repair with note and part", http.StatusCreated, call(t, http.MethodPost, path,
		map[string]any{"result": "Passed", "repair": true, "note": "Hebel gängig gemacht", "parts": []int{lever.ID}}, nil))
	today := time.Now().UTC().Format("2006-01-02")
	report := send(http.MethodGet, "/export/pdf?start_date="+today+"&end_date="+today+"&title=Test", testToken, testOrganization, nil)
	if report.Code != http.StatusOK || !bytes.HasPrefix(report.Body.Bytes(), []byte("%PDF")) {
		t.Errorf("report with replaced parts: want a PDF, got status %d", report.Code)
	}

	// Renaming and deleting parts keeps the old names in the history.
	wantStatus(t, "rename and delete parts", http.StatusOK, call(t, http.MethodPut, "/material-types/"+strconv.Itoa(mt.ID),
		map[string]any{"name": "Repair parts type", "parts": []part{{ID: cam.ID, Name: "Klemmnocke"}}}, nil))
	detail = getMaterial(t, material.ID)
	if c := detail.Checks[1]; !slices.Equal(c.Parts, []string{"Nocke", "Feder"}) {
		t.Errorf("the history should keep the old names, got %v", c.Parts)
	}
	if n := countRows(t, `SELECT COUNT(*) FROM check_parts WHERE check_id = $1 AND part_id IS NULL`, first.ID); n != 1 {
		t.Errorf("the deleted part should leave 1 row without part_id, got %d", n)
	}

	// After a change of type only the new type's parts fit.
	wantStatus(t, "change type", http.StatusOK, call(t, http.MethodPut, fmt.Sprintf("/materials/%d", material.ID), map[string]any{"material_type_id": other.ID}, nil))
	wantStatus(t, "part of the old type", http.StatusBadRequest, call(t, http.MethodPost, path,
		map[string]any{"result": "Passed", "repair": true, "parts": []int{cam.ID}}, nil))
	wantStatus(t, "part of the new type", http.StatusCreated, call(t, http.MethodPost, path,
		map[string]any{"result": "Passed", "repair": true, "parts": []int{other.Parts[0].ID}}, nil))
}

func TestDeletingTypesAndOrganizationsWithParts(t *testing.T) {
	unused := createTypeWithParts(t, "Unused parts type", "Nocke", "Feder")
	wantStatus(t, "delete type with parts", http.StatusOK, call(t, http.MethodDelete, "/material-types/"+strconv.Itoa(unused.ID), nil, nil))
	if n := countRows(t, `SELECT COUNT(*) FROM material_type_parts WHERE material_type_id = $1`, unused.ID); n != 0 {
		t.Errorf("%d parts of the deleted type are left", n)
	}

	owner, organization := mustRegister(uniqueEmail("parts-doomed"), "Parts doomed organization")
	as := func(method, path string, body, out any) int {
		return callAs(t, owner, organization, method, path, body, out)
	}
	var mt models.MaterialType
	wantStatus(t, "create type", http.StatusOK, as(http.MethodPost, "/material-types", map[string]any{"name": "Doomed parts type", "parts": []part{{Name: "Nocke"}}}, &mt))
	var m models.MaterialDetail
	wantStatus(t, "create material", http.StatusCreated, as(http.MethodPost, "/materials", map[string]any{"tag_id": "PARTS-DOOMED-0001", "material_type_id": mt.ID}, &m))
	wantStatus(t, "repair", http.StatusCreated, as(http.MethodPost, fmt.Sprintf("/materials/%d/checks", m.ID),
		map[string]any{"result": "Passed", "repair": true, "parts": []int{mt.Parts[0].ID}}, nil))
	if n := countRows(t, `SELECT COUNT(*) FROM check_parts WHERE organization_id = $1`, organization); n != 1 {
		t.Fatalf("want 1 replaced part, got %d", n)
	}

	wantStatus(t, "delete organization", http.StatusNoContent, as(http.MethodDelete, "/organization", map[string]string{"confirm_name": "Parts doomed organization"}, nil))
	for _, table := range []string{"material_type_parts", "check_parts"} {
		if n := countRows(t, "SELECT COUNT(*) FROM "+table+" WHERE organization_id = $1", organization); n != 0 {
			t.Errorf("%d rows left in %s", n, table)
		}
	}
}
