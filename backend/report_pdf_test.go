package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/RackLog/racklog/backend/models"
)

// reportPDFOrganization registers an organization of its own, so that its
// inspections alone count, and returns a call as its owner.
func reportPDFOrganization(t *testing.T, prefix string) (as func(method, path string, body, out any) int, token string, organization int) {
	t.Helper()
	token, organization = mustRegister(uniqueEmail(prefix), "Report "+prefix+" organization")
	return func(method, path string, body, out any) int {
		return callAs(t, token, organization, method, path, body, out)
	}, token, organization
}

// reportPDFFirstCheckDate returns "first_check_date" of GET /statistics as raw JSON.
func reportPDFFirstCheckDate(t *testing.T, as func(method, path string, body, out any) int) string {
	t.Helper()
	var stats map[string]json.RawMessage
	wantStatus(t, "statistics", http.StatusOK, as(http.MethodGet, "/statistics?start_date=2024-01-01&end_date=2024-01-31", nil, &stats))
	raw, ok := stats["first_check_date"]
	if !ok {
		t.Fatal("first_check_date is missing")
	}
	return string(raw)
}

func TestStatisticsFirstCheckDate(t *testing.T) {
	as, _, _ := reportPDFOrganization(t, "first-check")
	if got := reportPDFFirstCheckDate(t, as); got != "null" {
		t.Errorf("an organization without inspections: want null, got %s", got)
	}

	var mt models.MaterialType
	wantStatus(t, "type", http.StatusOK, as(http.MethodPost, "/material-types", map[string]any{"name": "First check type"}, &mt))
	var m models.MaterialDetail
	wantStatus(t, "gear", http.StatusCreated, as(http.MethodPost, "/materials",
		map[string]any{"tag_id": "FIRSTCHECK-0001", "material_type_id": mt.ID, "initial_check_date": "2022-08-01"}, &m))
	// Late in the evening in Germany, already the next day there, is still
	// the earlier day in UTC.
	wantStatus(t, "earlier check", http.StatusCreated, as(http.MethodPost, fmt.Sprintf("/materials/%d/checks", m.ID),
		map[string]any{"result": "Passed", "date": "2021-06-16T01:30:00+02:00"}, nil))

	// Another organization's older inspection does not count.
	alien, _, _ := reportPDFOrganization(t, "first-check-alien")
	var alienType models.MaterialType
	wantStatus(t, "foreign type", http.StatusOK, alien(http.MethodPost, "/material-types", map[string]any{"name": "First check type"}, &alienType))
	wantStatus(t, "foreign gear", http.StatusCreated, alien(http.MethodPost, "/materials",
		map[string]any{"tag_id": "FIRSTCHECK-ALIEN-0001", "material_type_id": alienType.ID, "initial_check_date": "2018-01-01"}, nil))

	first := reportPDFFirstCheckDate(t, as)
	if first != `"2021-06-15"` {
		t.Fatalf("want \"2021-06-15\", got %s", first)
	}
	if got := reportPDFFirstCheckDate(t, alien); got != `"2018-01-01"` {
		t.Errorf("foreign organization: want \"2018-01-01\", got %s", got)
	}

	// As a start date it takes in every inspection.
	var stats struct {
		Detailed []struct {
			MaterialID int `json:"material_id"`
		} `json:"detailed"`
	}
	var day string
	json.Unmarshal([]byte(first), &day)
	wantStatus(t, "statistics from the first day", http.StatusOK, as(http.MethodGet, "/statistics?start_date="+day+"&end_date="+day, nil, &stats))
	if len(stats.Detailed) != 1 || stats.Detailed[0].MaterialID != m.ID {
		t.Errorf("the first day should hold the earliest inspection, got %+v", stats)
	}
}

func TestReportWithRepairs(t *testing.T) {
	as, token, organization := reportPDFOrganization(t, "pdf-repairs")
	var repaired, plain models.MaterialType
	wantStatus(t, "type with parts", http.StatusOK, as(http.MethodPost, "/material-types",
		map[string]any{"name": "Repaired type", "parts": []part{{Name: "Seil"}, {Name: "Bremsnocke"}}}, &repaired))
	wantStatus(t, "plain type", http.StatusOK, as(http.MethodPost, "/material-types", map[string]any{"name": "Plain type"}, &plain))
	var device, other models.MaterialDetail
	wantStatus(t, "gear", http.StatusCreated, as(http.MethodPost, "/materials",
		map[string]any{"tag_id": "PDFREPAIR-0001", "alt_name": "Gerät", "material_type_id": repaired.ID, "initial_check_date": "2022-05-01"}, &device))
	wantStatus(t, "other gear", http.StatusCreated, as(http.MethodPost, "/materials",
		map[string]any{"tag_id": "PDFREPAIR-0002", "material_type_id": plain.ID, "initial_check_date": "2022-05-01"}, &other))
	for _, body := range []map[string]any{
		{"result": "Passed", "repair": true, "parts": []int{repaired.Parts[0].ID}, "date": "2022-05-10"},
		{"result": "Passed", "repair": true, "parts": []int{repaired.Parts[0].ID, repaired.Parts[1].ID}, "date": "2022-05-12"},
		{"result": "Passed", "repair": true, "note": "Geölt", "date": "2022-05-14"},
	} {
		wantStatus(t, "repair", http.StatusCreated, as(http.MethodPost, fmt.Sprintf("/materials/%d/checks", device.ID), body, nil))
	}

	cases := []struct {
		what  string
		query string
		want  int
	}{
		{"repairs only", "sections=repairs", http.StatusOK},
		{"inspected and repaired gear", "sections=checked,repairs", http.StatusOK},
		{"all tables", "sections=checked,open,repairs", http.StatusOK},
		{"repairs of the repaired type", fmt.Sprintf("sections=repairs&types=%d", repaired.ID), http.StatusOK},
		{"repairs of a type without any", fmt.Sprintf("sections=repairs&types=%d", plain.ID), http.StatusNotFound},
		{"inspected gear of a type without repairs", fmt.Sprintf("sections=checked,repairs&types=%d", plain.ID), http.StatusOK},
		{"repairs of a range without any", "sections=repairs&start_date=2022-06-01&end_date=2022-06-30", http.StatusNotFound},
		{"repairs of gear in a collection", "sections=repairs&collections=999999999", http.StatusNotFound},
		{"default report", "", http.StatusOK},
	}
	for _, c := range cases {
		query := c.query
		if !strings.Contains(query, "start_date") {
			query += "&start_date=2022-05-01&end_date=2022-05-31"
		}
		rec := send(http.MethodGet, "/export/pdf?title=Test&"+query, token, organization, nil)
		if rec.Code != c.want {
			t.Errorf("%s: want status %d, got %d", c.what, c.want, rec.Code)
			continue
		}
		if c.want == http.StatusOK && (rec.Header().Get("Content-Type") != "application/pdf" || !bytes.HasPrefix(rec.Body.Bytes(), []byte("%PDF"))) {
			t.Errorf("%s: want a PDF, got %q", c.what, rec.Header().Get("Content-Type"))
		}
	}
}
