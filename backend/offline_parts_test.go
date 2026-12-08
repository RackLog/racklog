package main

import (
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// offlinePartsRepair is a repair as the app sends it from its outbox.
func offlinePartsRepair(ids []int, names []string) map[string]any {
	body := map[string]any{"result": "Passed", "repair": true, "parts": ids}
	if names != nil {
		body["part_names"] = names
	}
	return body
}

// A repair saved offline still names a part that was removed from the type
// meanwhile; it is kept by the name the app sent.
func TestOfflineRepairWithRemovedPart(t *testing.T) {
	mt := createTypeWithParts(t, "Offline parts type", "Seil", "Bremsnocke", "Feder")
	rope, cam, spring := mt.Parts[0], mt.Parts[1], mt.Parts[2]
	material := createMaterial(t, "OFFLINE-PARTS-0001", mt.ID, "2025-02-01")
	path := fmt.Sprintf("/materials/%d/checks", material.ID)

	wantStatus(t, "remove a part", http.StatusOK, call(t, http.MethodPut, "/material-types/"+strconv.Itoa(mt.ID),
		map[string]any{"name": "Offline parts type", "parts": []part{{ID: rope.ID, Name: "Seil"}, {ID: spring.ID, Name: "Feder"}}}, nil))

	refused := []struct {
		what  string
		check map[string]any
	}{
		{"removed part without names", offlinePartsRepair([]int{rope.ID, cam.ID}, nil)},
		{"fewer names than parts", offlinePartsRepair([]int{rope.ID, cam.ID}, []string{"Seil"})},
		{"more names than parts", offlinePartsRepair([]int{cam.ID}, []string{"Bremsnocke", "Seil"})},
		{"removed part with an empty name", offlinePartsRepair([]int{rope.ID, cam.ID}, []string{"Seil", "  "})},
		{"removed part with a too long name", offlinePartsRepair([]int{cam.ID}, []string{strings.Repeat("ä", 101)})},
		{"names without parts", map[string]any{"result": "Passed", "repair": true, "note": "x", "part_names": []string{"Seil"}}},
	}
	for _, c := range refused {
		wantStatus(t, c.what, http.StatusBadRequest, call(t, http.MethodPost, path, c.check, nil))
	}
	if n := len(getMaterial(t, material.ID).Checks); n != 1 {
		t.Fatalf("refused repairs were stored: %d checks", n)
	}

	// The removed part comes after the known one; sent twice, it is one repair.
	repair := offlinePartsRepair([]int{cam.ID, rope.ID, cam.ID}, []string{" Bremsnocke ", "Seil", "Bremsnocke"})
	repair["client_id"] = "0e7d6c5b-4a39-4281-9f0e-1d2c3b4a5f6e"
	var first, second struct {
		ID int `json:"id"`
	}
	wantStatus(t, "repair with a removed part", http.StatusCreated, call(t, http.MethodPost, path, repair, &first))
	wantStatus(t, "same repair again", http.StatusOK, call(t, http.MethodPost, path, repair, &second))
	if first.ID == 0 || first.ID != second.ID {
		t.Errorf("both attempts should name the same check, got %d and %d", first.ID, second.ID)
	}
	if n := countRows(t, `SELECT COUNT(*) FROM check_parts WHERE check_id = $1 AND part_id IS NULL AND part_name = 'Bremsnocke'`, first.ID); n != 1 {
		t.Errorf("want the removed part stored once by its name without part_id, got %d rows", n)
	}
	if n := countRows(t, `SELECT COUNT(*) FROM check_parts WHERE check_id = $1 AND part_id = $2`, first.ID, rope.ID); n != 1 {
		t.Errorf("want the known part stored with its part_id, got %d rows", n)
	}
	detail := getMaterial(t, material.ID)
	if len(detail.Checks) != 2 {
		t.Fatalf("want 2 checks, got %d", len(detail.Checks))
	}
	if c := detail.Checks[0]; c.ID != first.ID || !c.Repair || !slices.Equal(c.Parts, []string{"Seil", "Bremsnocke"}) {
		t.Errorf("want the repair with Seil and Bremsnocke, got %+v", c)
	}

	// A name that a known part of the repair has, or another removed part
	// has, is stored once.
	var twins struct {
		ID int `json:"id"`
	}
	wantStatus(t, "repair with a name twice", http.StatusCreated, call(t, http.MethodPost, path,
		offlinePartsRepair([]int{spring.ID, cam.ID, -7, -8}, []string{"Feder", "Feder", "Öse", "Öse"}), &twins))
	if n := countRows(t, `SELECT COUNT(*) FROM check_parts WHERE check_id = $1`, twins.ID); n != 2 {
		t.Errorf("want Feder and Öse once each, got %d rows", n)
	}
	if c := getMaterial(t, material.ID).Checks[0]; !slices.Equal(c.Parts, []string{"Feder", "Öse"}) {
		t.Errorf("want Feder and Öse, got %v", c.Parts)
	}

	// Names along with known parts change nothing: the type's names count.
	var known struct {
		ID int `json:"id"`
	}
	wantStatus(t, "known parts with other names", http.StatusCreated, call(t, http.MethodPost, path,
		offlinePartsRepair([]int{spring.ID, rope.ID}, []string{"Alt", "Älter"}), &known))
	if c := getMaterial(t, material.ID).Checks[0]; c.ID != known.ID || !slices.Equal(c.Parts, []string{"Seil", "Feder"}) {
		t.Errorf("want the type's names in its order, got %+v", c)
	}
}

// Gear that changed its type while a repair waited on the device keeps the
// old type's part by its name.
func TestOfflineRepairAfterTypeChange(t *testing.T) {
	old := createTypeWithParts(t, "Offline old type", "Seil")
	current := createTypeWithParts(t, "Offline new type", "Karabiner")
	material := createMaterial(t, "OFFLINE-PARTS-0002", old.ID, "2025-02-01")
	path := fmt.Sprintf("/materials/%d/checks", material.ID)

	wantStatus(t, "change type", http.StatusOK, call(t, http.MethodPut, fmt.Sprintf("/materials/%d", material.ID),
		map[string]any{"material_type_id": current.ID}, nil))
	wantStatus(t, "old part without names", http.StatusBadRequest, call(t, http.MethodPost, path,
		offlinePartsRepair([]int{old.Parts[0].ID}, nil), nil))

	var repair struct {
		ID int `json:"id"`
	}
	wantStatus(t, "old and new part with names", http.StatusCreated, call(t, http.MethodPost, path,
		offlinePartsRepair([]int{old.Parts[0].ID, current.Parts[0].ID}, []string{"Seil", "Karabiner"}), &repair))
	if c := getMaterial(t, material.ID).Checks[0]; c.ID != repair.ID || !slices.Equal(c.Parts, []string{"Karabiner", "Seil"}) {
		t.Errorf("want the new type's part first, then the old one, got %+v", c)
	}
	if n := countRows(t, `SELECT COUNT(*) FROM check_parts WHERE check_id = $1 AND part_id IS NULL AND part_name = 'Seil'`, repair.ID); n != 1 {
		t.Errorf("want the old type's part without part_id, got %d rows", n)
	}
}
