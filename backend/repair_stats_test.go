package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"testing"
	"time"
)

// repairStatsRow is an entry of "repairs" in GET /statistics.
type repairStatsRow struct {
	MaterialID     int       `json:"material_id"`
	MaterialTypeID int       `json:"material_type_id"`
	MaterialType   string    `json:"material_type"`
	TagID          string    `json:"tag_id"`
	AltName        string    `json:"alt_name"`
	Active         bool      `json:"active"`
	Count          int       `json:"count"`
	LastDate       time.Time `json:"last_date"`
	Parts          []struct {
		Name  string `json:"name"`
		Count int    `json:"count"`
	} `json:"parts"`
}

// repairStatsResponse is the part of GET /statistics these tests look at.
type repairStatsResponse struct {
	Detailed []struct {
		MaterialID int      `json:"material_id"`
		Repair     bool     `json:"repair"`
		Parts      []string `json:"parts"`
	} `json:"detailed"`
	Repairs []repairStatsRow `json:"repairs"`
}

// repairStatsCheck records an inspection on the given day as the test owner.
func repairStatsCheck(t *testing.T, materialID int, body map[string]any) {
	t.Helper()
	wantStatus(t, fmt.Sprintf("check of %d on %v", materialID, body["date"]), http.StatusCreated,
		call(t, http.MethodPost, fmt.Sprintf("/materials/%d/checks", materialID), body, nil))
}

// repairStatsOf returns the repairs of the given gear, in the order of the
// response.
func repairStatsOf(rows []repairStatsRow, ids ...int) []repairStatsRow {
	var mine []repairStatsRow
	for _, r := range rows {
		if slices.Contains(ids, r.MaterialID) {
			mine = append(mine, r)
		}
	}
	return mine
}

func repairStatsParts(r repairStatsRow) string {
	s := ""
	for _, p := range r.Parts {
		s += fmt.Sprintf("%s:%d ", p.Name, p.Count)
	}
	return s
}

func TestRepairStatistics(t *testing.T) {
	mt := createTypeWithParts(t, "Repair stats type", "Nocke", "Feder", "Hebel")
	cam, spring, lever := mt.Parts[0], mt.Parts[1], mt.Parts[2]
	often := createMaterial(t, "REPSTAT-OFTEN-0001", mt.ID, "2023-02-01")
	noted := createMaterial(t, "REPSTAT-NOTED-0001", mt.ID, "2023-02-01")
	gone := createMaterial(t, "REPSTAT-GONE-0001", mt.ID, "2023-02-01")
	never := createMaterial(t, "REPSTAT-NEVER-0001", mt.ID, "2023-02-01")

	// Three repairs, the newest with two parts.
	repairStatsCheck(t, often.ID, map[string]any{"result": "Passed", "repair": true, "note": "Gereinigt", "date": "2023-03-05"})
	repairStatsCheck(t, often.ID, map[string]any{"result": "Passed", "repair": true, "parts": []int{cam.ID}, "date": "2023-03-10"})
	repairStatsCheck(t, often.ID, map[string]any{"result": "Passed", "repair": true, "parts": []int{spring.ID, cam.ID}, "date": "2023-03-12"})
	// One repair with a note only; a plain inspection and a repair after the
	// range do not count.
	repairStatsCheck(t, noted.ID, map[string]any{"result": "Passed", "repair": true, "note": "Seil gekürzt", "date": "2023-03-20"})
	repairStatsCheck(t, noted.ID, map[string]any{"result": "Passed", "date": "2023-03-21"})
	repairStatsCheck(t, noted.ID, map[string]any{"result": "Passed", "repair": true, "note": "Später", "date": "2023-04-15"})
	// One earlier repair with two parts replaced once each, then discarded.
	repairStatsCheck(t, gone.ID, map[string]any{"result": "Passed", "repair": true, "parts": []int{lever.ID, cam.ID}, "date": "2023-03-15"})
	repairStatsCheck(t, gone.ID, map[string]any{"result": "Discarded", "date": "2023-03-25"})
	// A plain inspection only.
	repairStatsCheck(t, never.ID, map[string]any{"result": "Passed", "date": "2023-03-20"})

	// Removing a part from the type keeps it counted under its name.
	wantStatus(t, "remove a part", http.StatusOK, call(t, http.MethodPut, "/material-types/"+strconv.Itoa(mt.ID),
		map[string]any{"name": "Repair stats type", "parts": []map[string]any{{"id": cam.ID, "name": "Nocke"}, {"id": lever.ID, "name": "Hebel"}}}, nil))

	// Another organization repairs its gear in the same range.
	alienToken, alienOrg := mustRegister(uniqueEmail("repair-stats"), "Repair stats organization")
	var alienType struct {
		ID int `json:"id"`
	}
	wantStatus(t, "foreign type", http.StatusOK, callAs(t, alienToken, alienOrg, http.MethodPost, "/material-types",
		map[string]any{"name": "Repair stats type", "check_interval_days": 365}, &alienType))
	var alien struct {
		ID int `json:"id"`
	}
	wantStatus(t, "foreign gear", http.StatusCreated, callAs(t, alienToken, alienOrg, http.MethodPost, "/materials",
		map[string]any{"tag_id": "REPSTAT-ALIEN-0001", "material_type_id": alienType.ID, "initial_check_date": "2023-02-01"}, &alien))
	for _, day := range []string{"2023-03-06", "2023-03-07", "2023-03-08", "2023-03-09"} {
		wantStatus(t, "foreign repair", http.StatusCreated, callAs(t, alienToken, alienOrg, http.MethodPost,
			fmt.Sprintf("/materials/%d/checks", alien.ID), map[string]any{"result": "Passed", "repair": true, "note": "Fremd", "date": day}, nil))
	}

	var stats repairStatsResponse
	wantStatus(t, "statistics", http.StatusOK,
		call(t, http.MethodGet, "/statistics?start_date=2023-03-01&end_date=2023-03-31", nil, &stats))

	if slices.ContainsFunc(stats.Repairs, func(r repairStatsRow) bool { return r.MaterialID == alien.ID }) {
		t.Errorf("repairs of another organization are listed: %+v", stats.Repairs)
	}
	got := repairStatsOf(stats.Repairs, often.ID, noted.ID, gone.ID, never.ID)
	if len(got) != 3 {
		t.Fatalf("want 3 repaired pieces of gear, got %+v", got)
	}
	day := func(s string) time.Time { d, _ := time.Parse("2006-01-02", s); return d }
	want := []struct {
		id     int
		tag    string
		active bool
		count  int
		last   time.Time
		parts  string
	}{
		{often.ID, "REPSTAT-OFTEN-0001", true, 3, day("2023-03-12"), "Nocke:2 Feder:1 "},
		{noted.ID, "REPSTAT-NOTED-0001", true, 1, day("2023-03-20"), ""},
		{gone.ID, "REPSTAT-GONE-0001", false, 1, day("2023-03-15"), "Hebel:1 Nocke:1 "},
	}
	for i, w := range want {
		r := got[i]
		if r.MaterialID != w.id || r.TagID != w.tag || r.Active != w.active || r.Count != w.count ||
			!r.LastDate.Equal(w.last) || repairStatsParts(r) != w.parts {
			t.Errorf("repairs[%d]: want %+v, got %+v (parts %q)", i, w, r, repairStatsParts(r))
		}
		if r.MaterialTypeID != mt.ID || r.MaterialType != "Repair stats type" || r.AltName != "Test "+w.tag {
			t.Errorf("repairs[%d]: wrong type or name: %+v", i, r)
		}
		if r.Parts == nil {
			t.Errorf("repairs[%d]: parts should be [], not null", i)
		}
	}

	// The newest inspection of the range carries its replaced parts.
	for _, d := range stats.Detailed {
		switch d.MaterialID {
		case often.ID:
			if !d.Repair || !slices.Equal(d.Parts, []string{"Nocke", "Feder"}) {
				t.Errorf("detailed row of the repaired gear: want the repair with Nocke and Feder, got %+v", d)
			}
		case noted.ID, never.ID, gone.ID:
			if len(d.Parts) != 0 {
				t.Errorf("detailed row without replaced parts lists some: %+v", d)
			}
		}
	}

	// The other organization sees its own repairs only.
	var alienStats repairStatsResponse
	wantStatus(t, "foreign statistics", http.StatusOK, callAs(t, alienToken, alienOrg, http.MethodGet,
		"/statistics?start_date=2023-03-01&end_date=2023-03-31", nil, &alienStats))
	if len(alienStats.Repairs) != 1 || alienStats.Repairs[0].MaterialID != alien.ID || alienStats.Repairs[0].Count != 4 {
		t.Errorf("foreign organization: want its one piece of gear with 4 repairs, got %+v", alienStats.Repairs)
	}

	// A range without repairs gives an empty list, not null.
	rec := send(http.MethodGet, "/statistics?start_date=2019-01-01&end_date=2019-01-31", testToken, testOrganization, nil)
	wantStatus(t, "statistics of an empty range", http.StatusOK, rec.Code)
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatal(err)
	}
	if string(raw["repairs"]) != "[]" {
		t.Errorf("want \"repairs\": [] for an empty range, got %s", raw["repairs"])
	}
}
