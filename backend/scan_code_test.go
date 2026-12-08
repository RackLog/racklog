package main

import (
	"encoding/json"
	"net/http"
	"net/url"
	"testing"

	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/scannable"
)

// A manufacturer's code finds the piece with the serial number in it, when no
// tag is that code. The codes themselves are tested in productcode.
func TestScanManufacturerCode(t *testing.T) {
	token, org := mustRegister(uniqueEmail("codes"), "Herstellercodes")
	as := func(method, path string, body, out any) int {
		t.Helper()
		return callAs(t, token, org, method, path, body, out)
	}
	var mt models.MaterialType
	wantStatus(t, "create type", http.StatusOK, as(http.MethodPost, "/material-types", map[string]any{"name": "Gerät"}, &mt))
	piece := func(tag, serial string) int {
		t.Helper()
		var created models.MaterialDetail
		wantStatus(t, "create "+tag, http.StatusCreated, as(http.MethodPost, "/materials",
			map[string]any{"tag_id": tag, "serial_number": serial, "material_type_id": mt.ID}, &created))
		return created.ID
	}
	gs1 := piece("CODE-TAG-1", "ABC123")
	skylotec := piece("CODE-TAG-2", "123456-001")
	tagged := piece("(01)04012345678901(21)XYZ", "")
	piece("CODE-TAG-3", "XYZ")
	piece("CODE-TAG-4", "DUP")
	piece("CODE-TAG-5", "(21)dup")

	find := func(code string) int {
		t.Helper()
		var found []models.MaterialSummary
		wantStatus(t, "search "+code, http.StatusOK, as(http.MethodGet, "/materials?tag_id="+url.QueryEscape(code), nil, &found))
		if len(found) > 1 {
			t.Errorf("%q found %d pieces", code, len(found))
		}
		if len(found) == 0 {
			return 0
		}
		return found[0].ID
	}
	for code, want := range map[string]int{
		"(01)04012345678901(21)ABC123(11)240500":      gs1,
		"]d2010401234567890121abc123":                 gs1,
		"//A-041++123456-001++10/2020++4012345000016": skylotec,
		// The tag comes first, even when another piece has the serial number.
		"(01)04012345678901(21)XYZ": tagged,
		// Two pieces stand for the code: one by the serial in it, one by the code.
		"(21)DUP": 0,
		// No piece has the serial number.
		"(01)04012345678901(21)NONE": 0,
		// Only looks like GS1, so it is no code with a serial number.
		"010401234567890121ABC123": 0,
		// A wrong check digit.
		"//A-041++123456-001++10/2020++4012345000017": 0,
	} {
		if got := find(code); got != want {
			t.Errorf("%q found piece %d, want %d", code, got, want)
		}
	}

	// The word search finds the serial number in a code too.
	var listed []models.MaterialSummary
	wantStatus(t, "search words", http.StatusOK, as(http.MethodGet,
		"/materials?q="+url.QueryEscape("//A-041++123456-001++10/2020++4012345000016"), nil, &listed))
	if len(listed) != 1 || listed[0].ID != skylotec {
		t.Errorf("want the word search to find piece %d by the code, got %+v", skylotec, listed)
	}

	// A scan records the inspection on the piece the code names.
	var res struct {
		Status   string                 `json:"status"`
		Material *models.MaterialDetail `json:"material"`
	}
	body := map[string]any{"tag_id": "(01)04012345678901(21)ABC123", "result": "Passed",
		"date": "2026-02-01T09:30:00Z", "client_id": "77777777-7777-4777-8777-777777777771"}
	wantStatus(t, "scan", http.StatusOK, as(http.MethodPost, "/scans", body, &res))
	if res.Status != "recorded" || res.Material == nil || res.Material.ID != gs1 {
		t.Errorf("want the inspection recorded on piece %d, got %+v", gs1, res)
	}

	// Scannable keeps some codes whole as the serial number; the import takes
	// the serial number and the month of manufacture out of them.
	file := scannableFile(
		map[string]string{"Serial Number": "0104012345678901" + "21IMP-1\x1d" + "11230900", "Item": "Seil",
			"ID": "code0001", "Latest Inspection Result": "No Result"},
		map[string]string{"Serial Number": "//A-041++654321-002++10/2020++4012345000016", "Item": "Seil",
			"ID": "code0002", "Date of Manufacture": "2021-03-01", "Latest Inspection Result": "No Result"},
	)
	rec := importScannable(token, org, file, false)
	wantStatus(t, "import: "+rec.Body.String(), http.StatusOK, rec.Code)
	var result scannable.Result
	if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || result.Materials != 2 {
		t.Fatalf("want 2 pieces imported, got %+v (%v)", result, err)
	}
	for code, want := range map[string]struct{ serial, produced string }{
		"(01)04012345678901(21)IMP-1":                 {"IMP-1", "2023-09"},
		"//A-041++654321-002++10/2020++4012345000016": {"654321-002", "2021-03"},
	} {
		id := find(code)
		if id == 0 {
			t.Errorf("%q found no imported piece", code)
			continue
		}
		if got := getMaterial0(t, token, org, id); got.SerialNumber != want.serial || got.ProductionDate != want.produced {
			t.Errorf("%q: want serial %q made %s, got %q made %s", code, want.serial, want.produced, got.SerialNumber, got.ProductionDate)
		}
	}
}
