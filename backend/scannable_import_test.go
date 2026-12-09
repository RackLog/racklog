package main

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"unicode"

	"github.com/RackLog/racklog/backend/catalog"
	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/scannable"
)

var scannableHeader = []string{"Serial Number", "Status", "Batch Number", "Alternative ID", "Item", "ID", "Link",
	"Product", "Variant", "Part Number", "Product Category", "Manufacturer", "NFC Aliases", "Other Aliases", "Folder",
	"Labels", "Assigned To", "SWL", "Certification", "Purchase Order", "Date of Manufacture", "Date of First Use",
	"Expiry Date", "Added To Inventory", "Latest Inspection Result", "Latest Inspection Date", "Inspected By",
	"Next Inspection Due", "Inspection Notes"}

// scannableFile writes an export like Scannable's: a byte order mark, then
// comma-separated rows. Each item gives the non-empty columns by name.
func scannableFile(items ...map[string]string) []byte {
	var buf bytes.Buffer
	buf.WriteString("\xef\xbb\xbf")
	w := csv.NewWriter(&buf)
	w.Write(scannableHeader)
	for _, item := range items {
		record := make([]string, len(scannableHeader))
		for i, column := range scannableHeader {
			record[i] = item[column]
		}
		w.Write(record)
	}
	w.Flush()
	return buf.Bytes()
}

func importScannable(token string, organization int, file []byte, dryRun bool) *httptest.ResponseRecorder {
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	part, _ := mw.CreateFormFile("file", "scannable-inventory.csv")
	part.Write(file)
	mw.WriteField("check_interval_days", "365")
	mw.WriteField("dry_run", strconv.FormatBool(dryRun))
	mw.Close()
	req := httptest.NewRequest(http.MethodPost, "/api/import/scannable", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Organization-ID", strconv.Itoa(organization))
	rec := httptest.NewRecorder()
	testRouter.ServeHTTP(rec, req)
	return rec
}

// uniqueCatalogEntry is a catalog entry whose part number no other entry has.
func uniqueCatalogEntry(t *testing.T) catalog.Entry {
	t.Helper()
	compact := func(s string) string {
		return strings.Map(func(c rune) rune {
			if unicode.IsLetter(c) || unicode.IsDigit(c) {
				return unicode.ToLower(c)
			}
			return -1
		}, s)
	}
	count := map[string]int{}
	for _, e := range catalog.All() {
		count[compact(e.PartNumber)]++
	}
	for _, e := range catalog.All() {
		if key := compact(e.PartNumber); key != "" && count[key] == 1 && e.CheckIntervalMonths != nil {
			return e
		}
	}
	t.Fatal("no catalog entry with a part number of its own")
	return catalog.Entry{}
}

func TestImportScannable(t *testing.T) {
	token, org := mustRegister(uniqueEmail("scannable"), "Scannable import")
	as := func(method, path string, body, out any) int {
		t.Helper()
		return callAs(t, token, org, method, path, body, out)
	}

	// A type of the same name exists already and is used as it is.
	var existing models.MaterialType
	wantStatus(t, "create type", http.StatusOK, as(http.MethodPost, "/material-types",
		map[string]any{"name": "Testgerät (X1)", "check_interval_days": 180}, &existing))

	entry := uniqueCatalogEntry(t)
	known := func(item map[string]string) map[string]string {
		item["Item"] = "Bekanntes Teil (" + entry.PartNumber + ")"
		item["Product"] = "Bekanntes Teil"
		item["Variant"] = "Bekanntes Teil"
		item["Part Number"] = entry.PartNumber
		item["Manufacturer"] = entry.Manufacturer
		item["Product Category"] = "Carabiners / Connectors"
		item["Added To Inventory"] = "2025-07-05"
		item["Inspected By"] = "Erika Muster"
		return item
	}
	other := func(item map[string]string) map[string]string {
		item["Item"] = "testgerät (x1)"
		item["Manufacturer"] = "Testwerk"
		return item
	}
	file := scannableFile(
		known(map[string]string{"Serial Number": "SN-1001", "Status": "Safe", "Alternative ID": "HMS 1", "ID": "imp0001",
			"Labels": "Seilgarten", "Date of Manufacture": "2021-05-01", "Date of First Use": "2021-09-14", "Batch Number": "0219",
			"Latest Inspection Result": "Passed", "Latest Inspection Date": "2025-07-05"}),
		known(map[string]string{"Serial Number": "SN-1002", "Status": "Monitoring", "ID": "imp0002", "Date of First Use": "2022-03",
			"NFC Aliases": "04:a1:b2:c3:d4:e5:f6", "Labels": "Seilgarten",
			"Latest Inspection Result": "Monitoring", "Latest Inspection Date": "2025-12-20"}),
		other(map[string]string{"Serial Number": "X-77", "Status": "Failed", "ID": "imp0003", "Labels": "Lager",
			"Latest Inspection Result": "Failed", "Latest Inspection Date": "2026-01-01"}),
		other(map[string]string{"ID": "imp0004", "Latest Inspection Result": "No Result"}),
		known(map[string]string{"Serial Number": "SN-1001", "Status": "Expired", "Expiry Date": "2025-06-01", "ID": "imp0005",
			"Latest Inspection Result": "Passed", "Latest Inspection Date": "2025-07-05"}),
	)

	read := func(rec *httptest.ResponseRecorder) scannable.Result {
		t.Helper()
		wantStatus(t, "import: "+rec.Body.String(), http.StatusOK, rec.Code)
		var res scannable.Result
		if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
			t.Fatal(err)
		}
		return res
	}
	gear := func() []models.MaterialSummary {
		t.Helper()
		var list []models.MaterialSummary
		wantStatus(t, "list gear", http.StatusOK, as(http.MethodGet, "/materials?limit=100", nil, &list))
		return list
	}

	// A dry run reports everything and keeps nothing.
	dry := read(importScannable(token, org, file, true))
	if !dry.DryRun || dry.Items != 5 || dry.Materials != 5 || dry.Checks != 4 || dry.Discarded != 1 ||
		dry.WithoutCheck != 1 || dry.WithTag != 1 || dry.WithSerial != 4 ||
		dry.TypesCreated != 1 || dry.TypesFromCatalog != 1 || dry.TypesReused != 1 ||
		strings.Join(dry.CollectionsCreated, ",") != "Seilgarten,Lager" {
		t.Fatalf("dry run reported wrong numbers: %+v", dry)
	}
	if n := len(gear()); n != 0 {
		t.Fatalf("a dry run kept %d pieces of gear", n)
	}

	done := read(importScannable(token, org, file, false))
	if done.DryRun || done.Materials != 5 || done.Checks != 4 {
		t.Fatalf("import reported wrong numbers: %+v", done)
	}
	notes := map[string]string{}
	for _, n := range done.Notes {
		notes[n.Item] += n.Text + " "
	}
	for item, want := range map[string]string{
		"HMS 1 · SN SN-1001": "",
		"Bekanntes Teil (" + entry.PartNumber + ") · SN SN-1002": "Monitoring",
		"testgerät (x1) · SN X-77":                               "ausgesondert",
		"testgerät (x1)":                                         "Ohne Prüfergebnis",
		"Bekanntes Teil (" + entry.PartNumber + ") · SN SN-1001": "abgelaufen",
	} {
		if !strings.Contains(notes[item], want) || (want == "" && notes[item] != "") {
			t.Errorf("notes of %q: want %q, got %q", item, want, notes[item])
		}
	}
	if !strings.Contains(notes["Bekanntes Teil ("+entry.PartNumber+") · SN SN-1001"], "Seriennummer hat schon") {
		t.Errorf("want a note on the second SN-1001, got %+v", done.Notes)
	}

	list := gear()
	if len(list) != 5 {
		t.Fatalf("want 5 pieces of gear, got %d", len(list))
	}
	bySerial := map[string]models.MaterialSummary{}
	for _, m := range list {
		if m.SerialNumber != "" && bySerial[m.SerialNumber].ID == 0 {
			bySerial[m.SerialNumber] = m
		}
	}
	first := getMaterial0(t, token, org, bySerial["SN-1001"].ID)
	if first.AltName != "HMS 1" || first.ProductionDate != "2021-05" || first.FirstUseDate != "2021-09-14" ||
		strings.Contains(first.Info, "Erster Einsatz") || first.CollectionName != "Seilgarten" ||
		first.CreatedAt.Format("2006-01-02") != "2025-07-05" ||
		!strings.Contains(first.Info, "Charge 0219") || !strings.Contains(first.Info, "https://app.scannable.io/imp0001") {
		t.Errorf("first piece imported wrong: %+v", first.MaterialSummary)
	}
	if len(first.Checks) != 1 || first.Checks[0].Result != "Passed" || first.Checks[0].CheckedByName != "" ||
		!strings.Contains(first.Checks[0].Note, "geprüft von Erika Muster") ||
		first.Checks[0].Date.Format("2006-01-02") != "2025-07-05" {
		t.Errorf("first inspection imported wrong: %+v", first.Checks)
	}
	if tagged := bySerial["SN-1002"]; tagged.TagID != "04A1B2C3D4E5F6" {
		t.Errorf("want the NFC alias as tag, got %q", tagged.TagID)
	}
	// A month is not a day of first use; it stays in the note.
	if monthly := bySerial["SN-1002"]; monthly.FirstUseDate != "" || !strings.Contains(monthly.Info, "Erster Einsatz 2022-03") {
		t.Errorf("want the month of first use in the note, got %q and %q", monthly.FirstUseDate, monthly.Info)
	}
	if failed := bySerial["X-77"]; failed.Active || failed.MaterialTypeID != existing.ID {
		t.Errorf("want the failed piece inactive and of the existing type, got %+v", failed)
	}

	var types []models.MaterialType
	wantStatus(t, "list types", http.StatusOK, as(http.MethodGet, "/material-types", nil, &types))
	for _, mt := range types {
		if mt.ID == bySerial["SN-1001"].MaterialTypeID {
			if mt.CatalogKey != entry.Key || mt.CheckIntervalDays == nil || mt.Manufacturer != entry.Manufacturer {
				t.Errorf("want the type linked to catalog entry %s, got %+v", entry.Key, mt)
			}
		}
		if mt.ID == existing.ID && (mt.CheckIntervalDays == nil || *mt.CheckIntervalDays != 180) {
			t.Errorf("the existing type was changed: %+v", mt)
		}
	}

	// A scan finds gear by its serial number when no tag matches, but only
	// when one piece has that number.
	type answer struct {
		Status   string                 `json:"status"`
		Material *models.MaterialDetail `json:"material"`
	}
	scan := func(code, clientID string) answer {
		t.Helper()
		var res answer
		body := map[string]any{"tag_id": code, "result": "Passed", "date": "2026-02-01T09:30:00Z", "client_id": clientID}
		wantStatus(t, "scan "+code, http.StatusOK, as(http.MethodPost, "/scans", body, &res))
		return res
	}
	if res := scan("sn-1002", "66666666-6666-4666-8666-666666666661"); res.Status != "recorded" ||
		res.Material == nil || res.Material.ID != bySerial["SN-1002"].ID {
		t.Errorf("want the inspection recorded by serial number, got %+v", res)
	}
	if res := scan("SN-1001", "66666666-6666-4666-8666-666666666662"); res.Status != "missing" {
		t.Errorf("want missing for a serial number two pieces have, got %q", res.Status)
	}
	var found []models.MaterialSummary
	wantStatus(t, "search by code", http.StatusOK, as(http.MethodGet, "/materials?tag_id=X-77", nil, &found))
	if len(found) != 1 || found[0].SerialNumber != "X-77" {
		t.Errorf("want the piece with serial number X-77, got %+v", found)
	}
	wantStatus(t, "search by words", http.StatusOK, as(http.MethodGet, "/materials?q=sn1002", nil, &found))
	if len(found) != 1 || found[0].SerialNumber != "SN-1002" {
		t.Errorf("want the search to find the serial number, got %+v", found)
	}

	// The same file again imports nothing.
	again := read(importScannable(token, org, file, false))
	if again.Materials != 0 || again.Skipped != 5 || len(gear()) != 5 {
		t.Errorf("a second import should skip everything, got %+v", again)
	}

	// Other files are refused with a message.
	rec := importScannable(token, org, []byte("tag_id;alt_name;date\n04A1B2C3D4E5F6;HMS 1;17.03.2025\n"), true)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "Scannable") {
		t.Errorf("want 400 for another file, got %d %s", rec.Code, rec.Body.String())
	}

	// Only admins import: it creates types and collections.
	inspector := joinOrganization(t, token, org, "inspector")
	if rec := importScannable(inspector, org, file, true); rec.Code != http.StatusForbidden {
		t.Errorf("want 403 for an inspector, got %d", rec.Code)
	}
}

func getMaterial0(t *testing.T, token string, org, id int) models.MaterialDetail {
	t.Helper()
	var detail models.MaterialDetail
	wantStatus(t, "get material", http.StatusOK, callAs(t, token, org, http.MethodGet, fmt.Sprintf("/materials/%d", id), nil, &detail))
	return detail
}

func TestMaterialSerialNumber(t *testing.T) {
	mt := createType(t, "Serial type", 365)
	var created models.MaterialDetail
	wantStatus(t, "create", http.StatusCreated, call(t, http.MethodPost, "/materials", map[string]any{
		"tag_id": "SERIAL-TAG-0001", "serial_number": "  PZ-2024-0815 ", "material_type_id": mt.ID,
	}, &created))
	if created.SerialNumber != "PZ-2024-0815" {
		t.Fatalf("want the trimmed serial number, got %q", created.SerialNumber)
	}

	// An update without the field keeps it, an empty one removes it.
	update := map[string]any{"alt_name": "Umbenannt", "material_type_id": mt.ID}
	wantStatus(t, "update", http.StatusOK, call(t, http.MethodPut, fmt.Sprintf("/materials/%d", created.ID), update, nil))
	if got := getMaterial(t, created.ID).SerialNumber; got != "PZ-2024-0815" {
		t.Errorf("an update without serial_number changed it to %q", got)
	}
	update["serial_number"] = ""
	wantStatus(t, "update", http.StatusOK, call(t, http.MethodPut, fmt.Sprintf("/materials/%d", created.ID), update, nil))
	if got := getMaterial(t, created.ID).SerialNumber; got != "" {
		t.Errorf("want the serial number removed, got %q", got)
	}

	long := map[string]any{"serial_number": strings.Repeat("9", 101), "material_type_id": mt.ID}
	wantStatus(t, "too long", http.StatusBadRequest, call(t, http.MethodPost, "/materials", long, nil))
}
