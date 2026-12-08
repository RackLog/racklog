package main

import (
	"bytes"
	"compress/zlib"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/RackLog/racklog/backend/models"
)

// pdfText returns the content of the PDF's streams, inflated where they
// are compressed. Text shows in it as "(text) Tj", in cp1252.
func pdfText(t *testing.T, data []byte) string {
	t.Helper()
	var text strings.Builder
	rest := data
	for {
		start := bytes.Index(rest, []byte("stream\n"))
		if start < 0 {
			break
		}
		rest = rest[start+len("stream\n"):]
		end := bytes.Index(rest, []byte("endstream"))
		if end < 0 {
			break
		}
		stream := rest[:end]
		rest = rest[end+len("endstream"):]
		if r, err := zlib.NewReader(bytes.NewReader(stream)); err == nil {
			if inflated, err := io.ReadAll(r); err == nil {
				stream = inflated
			}
		}
		text.Write(stream)
		text.WriteByte('\n')
	}
	return text.String()
}

// pdfCell is how text is written into a PDF stream: in parentheses, in
// cp1252, which for the German letters is Latin-1.
func pdfCell(text string) string {
	var b strings.Builder
	b.WriteByte('(')
	for _, r := range text {
		b.WriteByte(byte(r))
	}
	b.WriteByte(')')
	return b.String()
}

// reportPDF asks for the report of March 2024 and returns its text.
func reportPDF(t *testing.T, token string, organization int, query string) string {
	t.Helper()
	rec := send(http.MethodGet, "/export/pdf?title=Pr%C3%BCfbericht&start_date=2024-03-01&end_date=2024-03-31&"+query, token, organization, nil)
	wantStatus(t, "report "+query, http.StatusOK, rec.Code)
	if !bytes.HasPrefix(rec.Body.Bytes(), []byte("%PDF")) {
		t.Fatalf("report %s: want a PDF", query)
	}
	keepPDF(t, query, rec.Body.Bytes())
	return pdfText(t, rec.Body.Bytes())
}

// keptPDFs numbers the PDFs keepPDF keeps, in the order they were made.
var keptPDFs int

// keepPDF writes the PDF into REPORT_PDF_DIR, if it is set, to look at.
func keepPDF(t *testing.T, what string, data []byte) {
	dir := os.Getenv("REPORT_PDF_DIR")
	if dir == "" {
		return
	}
	keptPDFs++
	name := strings.NewReplacer("&", "_", "=", "-", ",", "+", "/", "-").Replace(t.Name() + "-" + what)
	os.WriteFile(fmt.Sprintf("%s/%03d-%s.pdf", dir, keptPDFs, name), data, 0o644)
}

func wantInPDF(t *testing.T, what, text string, cells ...string) {
	t.Helper()
	for _, cell := range cells {
		if !strings.Contains(text, pdfCell(cell)) {
			t.Errorf("%s: want %q in the PDF", what, cell)
		}
	}
}

func wantNotInPDF(t *testing.T, what, text string, cells ...string) {
	t.Helper()
	for _, cell := range cells {
		if strings.Contains(text, pdfCell(cell)) {
			t.Errorf("%s: want no %q in the PDF", what, cell)
		}
	}
}

// reportGear creates gear inspected on 2024-03-05 with a note and returns
// it with that inspection.
func reportGear(t *testing.T, as func(method, path string, body, out any) int, typeID int, tag string) (models.MaterialDetail, models.Check) {
	t.Helper()
	var m models.MaterialDetail
	wantStatus(t, "gear", http.StatusCreated, as(http.MethodPost, "/materials",
		map[string]any{"tag_id": tag, "material_type_id": typeID, "initial_check_date": "2024-01-10"}, &m))
	wantStatus(t, "inspection", http.StatusCreated, as(http.MethodPost, fmt.Sprintf("/materials/%d/checks", m.ID),
		map[string]any{"result": "Passed", "note": "Naht " + tag, "date": "2024-03-05T10:00:00Z"}, nil))
	wantStatus(t, "detail", http.StatusOK, as(http.MethodGet, fmt.Sprintf("/materials/%d", m.ID), nil, &m))
	return m, m.Checks[0]
}

// signedFixture is a signed sign-off of the checks, at the time.
func signedFixture(organization int, at time.Time, m models.MaterialDetail, checks ...models.Check) signOffFixture {
	// The items name one piece of gear; the report only goes by their checks.
	return signOffFixture{organization: organization, title: "Abnahme", signedAt: &at,
		signature: &models.Signature{Strokes: [][]int{{50, 300, 300, 80, 600, 320, 900, 100}}}, checks: checks, material: m}
}

func TestReportColumnsAndNotes(t *testing.T) {
	as, token, organization := reportPDFOrganization(t, "pdf-columns")
	var mt models.MaterialType
	wantStatus(t, "type", http.StatusOK, as(http.MethodPost, "/material-types", map[string]any{"name": "Spaltentyp"}, &mt))
	reportGear(t, as, mt.ID, "PDFCOL-0001")

	text := reportPDF(t, token, organization, "")
	wantInPDF(t, "default", text, "Tag-ID", "Alter Name", "Material Variante", "Zeitpunkt der Kontrolle", "Ergebnis",
		"Notiz: Naht PDFCOL-0001", "Materialprüfer/in")
	wantNotInPDF(t, "default", text, "Prüfer/in", "Abnahme", "Test User")

	text = reportPDF(t, token, organization, "columns=tag,inspector")
	wantInPDF(t, "tag and inspector", text, "Tag-ID", "Prüfer/in", "Test User", "PDFCOL-0001")
	wantNotInPDF(t, "tag and inspector", text, "Alter Name", "Material Variante", "Ergebnis", "Spaltentyp")

	text = reportPDF(t, token, organization, "notes=off&signature=off")
	wantNotInPDF(t, "without notes and signature", text, "Notiz: Naht PDFCOL-0001", "Materialprüfer/in", "Unterschrift")

	// All columns and a long type name still fit the page.
	var long models.MaterialType
	wantStatus(t, "long type", http.StatusOK, as(http.MethodPost, "/material-types",
		map[string]any{"name": strings.Repeat("Sehr langer Typname ", 4)}, &long))
	wantStatus(t, "long gear", http.StatusCreated, as(http.MethodPost, "/materials",
		map[string]any{"tag_id": strings.Repeat("LANG", 7), "alt_name": "Kurz", "material_type_id": long.ID, "initial_check_date": "2024-03-06"}, nil))
	reportPDF(t, token, organization, "columns=tag,name,type,date,result,inspector&sections=checked,open,repairs")
}

func TestReportPrintsTheSignOffs(t *testing.T) {
	as, token, organization := reportPDFOrganization(t, "pdf-sign-off")
	var mt models.MaterialType
	wantStatus(t, "type", http.StatusOK, as(http.MethodPost, "/material-types", map[string]any{"name": "Abnahmetyp"}, &mt))
	a, checkA := reportGear(t, as, mt.ID, "PDFSIGN-0001")
	_, checkB := reportGear(t, as, mt.ID, "PDFSIGN-0002")
	c, checkC := reportGear(t, as, mt.ID, "PDFSIGN-0003")

	text := reportPDF(t, token, organization, "")
	wantInPDF(t, "no sign-off", text, "Materialprüfer/in", "Ort, Datum", "Unterschrift")
	wantNotInPDF(t, "no sign-off", text, "Abgenommen von", "Abnahme")

	// An unsigned sign-off changes nothing.
	insertSignOff(t, signOffFixture{organization: organization, title: "Offen", checks: []models.Check{checkA, checkB, checkC}, material: a})
	text = reportPDF(t, token, organization, "")
	wantNotInPDF(t, "unsigned sign-off", text, "Abgenommen von")

	signedAt := time.Date(2024, 4, 2, 10, 0, 0, 0, time.UTC)
	insertSignOff(t, signedFixture(organization, signedAt, a, checkA, checkB, checkC))
	text = reportPDF(t, token, organization, "")
	wantInPDF(t, "signed for all", text, "Abgenommen von", "Jörg Müßig", "Sachkundiger für PSAgA")
	wantNotInPDF(t, "signed for all", text, "Materialprüfer/in", "Abnahme", "Ohne Abnahme, 1 Prüfung")

	text = reportPDF(t, token, organization, "signature=off")
	wantNotInPDF(t, "signature off", text, "Abgenommen von", "Jörg Müßig", "Materialprüfer/in")

	// Inspected again: the report shows the new inspection, which nobody
	// signed off. The sign-off does not vouch for it.
	wantStatus(t, "new inspection", http.StatusCreated, as(http.MethodPost, fmt.Sprintf("/materials/%d/checks", c.ID),
		map[string]any{"result": "Passed", "date": "2024-03-20T10:00:00Z"}, nil))
	text = reportPDF(t, token, organization, "")
	wantInPDF(t, "signed for some", text, "Abnahme 1, 2 Prüfungen", "Abnahme", "Ohne Abnahme, 1 Prüfung", "Materialprüfer/in")
	wantNotInPDF(t, "signed for some", text, "Abgenommen von")

	// A later sign-off of the new inspection: two sign-offs, nothing left over.
	var newest models.MaterialDetail
	wantStatus(t, "detail", http.StatusOK, as(http.MethodGet, fmt.Sprintf("/materials/%d", c.ID), nil, &newest))
	insertSignOff(t, signedFixture(organization, signedAt.Add(24*time.Hour), c, newest.Checks[0]))
	text = reportPDF(t, token, organization, "")
	wantInPDF(t, "two sign-offs", text, "Abnahme 1, 2 Prüfungen", "Abnahme 2, 1 Prüfung", "Abnahme")
	wantNotInPDF(t, "two sign-offs", text, "Ohne Abnahme, 1 Prüfung", "Materialprüfer/in", "Abgenommen von")

	// Another organization's report knows nothing of them.
	alien, alienToken, alienOrganization := reportPDFOrganization(t, "pdf-sign-off-alien")
	var alienType models.MaterialType
	wantStatus(t, "foreign type", http.StatusOK, alien(http.MethodPost, "/material-types", map[string]any{"name": "Abnahmetyp"}, &alienType))
	reportGear(t, alien, alienType.ID, "PDFSIGN-ALIEN-0001")
	text = reportPDF(t, alienToken, alienOrganization, "")
	wantNotInPDF(t, "foreign organization", text, "Jörg Müßig", "Abnahme")
}

// testLogo is a PNG of width × height pixels with a transparent corner.
func testLogo(t *testing.T, width, height int) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, width, height))
	for x := range width {
		for y := range height {
			img.Set(x, y, color.NRGBA{R: 0x1e, G: 0x6b, B: 0xd6, A: 0xff})
		}
	}
	img.Set(0, 0, color.NRGBA{})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// uploadLogo sends data as the multipart field "logo".
func uploadLogo(token string, organization int, data []byte) *httptest.ResponseRecorder {
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	part, _ := mw.CreateFormFile("logo", "logo.png")
	part.Write(data)
	mw.Close()
	req := httptest.NewRequest(http.MethodPut, "/api/organization/logo", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Organization-ID", strconv.Itoa(organization))
	rec := httptest.NewRecorder()
	testRouter.ServeHTTP(rec, req)
	return rec
}

// hasImage reports whether the PDF embeds an image.
func hasImage(data []byte) bool {
	return bytes.Contains(data, []byte("/Subtype /Image"))
}

func TestOrganizationLogo(t *testing.T) {
	as, token, organization := reportPDFOrganization(t, "logo")
	var mt models.MaterialType
	wantStatus(t, "type", http.StatusOK, as(http.MethodPost, "/material-types", map[string]any{"name": "Logotyp"}, &mt))
	m, check := reportGear(t, as, mt.ID, "LOGO-0001")
	report := func() []byte {
		rec := send(http.MethodGet, "/export/pdf?start_date=2024-03-01&end_date=2024-03-31", token, organization, nil)
		wantStatus(t, "report", http.StatusOK, rec.Code)
		keepPDF(t, "report", rec.Body.Bytes())
		return rec.Body.Bytes()
	}
	logoInfo := func() *models.OrganizationLogo {
		var org models.OrganizationDetail
		wantStatus(t, "organization", http.StatusOK, as(http.MethodGet, "/organization", nil, &org))
		return org.Logo
	}

	if logoInfo() != nil {
		t.Fatal("a new organization has no logo")
	}
	wantStatus(t, "no logo yet", http.StatusNotFound, send(http.MethodGet, "/organization/logo", token, organization, nil).Code)
	if hasImage(report()) {
		t.Error("a report without a logo has no image")
	}

	viewer := joinOrganization(t, token, organization, "viewer")
	wantStatus(t, "viewer uploads", http.StatusForbidden, uploadLogo(viewer, organization, testLogo(t, 60, 20)).Code)
	wantStatus(t, "not an image", http.StatusUnsupportedMediaType, uploadLogo(token, organization, []byte("<svg/>")).Code)
	wantStatus(t, "too large", http.StatusRequestEntityTooLarge, uploadLogo(token, organization, make([]byte, 3<<20)).Code)

	rec := uploadLogo(token, organization, testLogo(t, 60, 20))
	wantStatus(t, "upload", http.StatusOK, rec.Code)
	info := logoInfo()
	if info == nil || info.Width != 60 || info.Height != 20 {
		t.Fatalf("want a logo of 60 × 20 pixels, got %+v", info)
	}

	// Viewers see it.
	rec = send(http.MethodGet, "/organization/logo", viewer, organization, nil)
	wantStatus(t, "viewer reads the logo", http.StatusOK, rec.Code)
	if rec.Header().Get("Content-Type") != "image/png" {
		t.Errorf("want image/png, got %q", rec.Header().Get("Content-Type"))
	}
	if _, err := png.Decode(bytes.NewReader(rec.Body.Bytes())); err != nil {
		t.Errorf("the logo should be a PNG: %v", err)
	}
	if !hasImage(report()) {
		t.Error("the report should print the logo")
	}

	// The sign-off's PDF has it too.
	signOff := insertSignOff(t, signedFixture(organization, time.Date(2024, 4, 2, 10, 0, 0, 0, time.UTC), m, check))
	rec = send(http.MethodGet, fmt.Sprintf("/sign-offs/%d/pdf", signOff), token, organization, nil)
	wantStatus(t, "sign-off PDF", http.StatusOK, rec.Code)
	keepPDF(t, "sign-off", rec.Body.Bytes())
	if !hasImage(rec.Body.Bytes()) {
		t.Error("the sign-off's PDF should print the logo")
	}

	// Another organization has none.
	_, alienToken, alienOrganization := reportPDFOrganization(t, "logo-alien")
	wantStatus(t, "foreign logo", http.StatusNotFound, send(http.MethodGet, "/organization/logo", alienToken, alienOrganization, nil).Code)

	// A new one replaces it.
	wantStatus(t, "replace", http.StatusOK, uploadLogo(token, organization, testLogo(t, 30, 30)).Code)
	if info := logoInfo(); info == nil || info.Width != 30 || info.Height != 30 {
		t.Fatalf("want the new logo of 30 × 30 pixels, got %+v", info)
	}

	wantStatus(t, "viewer deletes", http.StatusForbidden, send(http.MethodDelete, "/organization/logo", viewer, organization, nil).Code)
	wantStatus(t, "delete", http.StatusNoContent, send(http.MethodDelete, "/organization/logo", token, organization, nil).Code)
	wantStatus(t, "delete again", http.StatusNoContent, send(http.MethodDelete, "/organization/logo", token, organization, nil).Code)
	if logoInfo() != nil {
		t.Error("the logo should be gone")
	}
	if hasImage(report()) {
		t.Error("the report should be without the logo again")
	}
}

func TestReportSignOffsStayWithTheInspections(t *testing.T) {
	as, token, organization := reportPDFOrganization(t, "pdf-sign-off-pages")
	var mt models.MaterialType
	wantStatus(t, "type", http.StatusOK, as(http.MethodPost, "/material-types", map[string]any{"name": "Seitentyp"}, &mt))
	// Enough rows that the sign-offs need a page of their own.
	var first models.MaterialDetail
	var checks []models.Check
	for i := range 42 {
		m, check := reportGear(t, as, mt.ID, fmt.Sprintf("PDFPAGE-%04d", i+1))
		if i == 0 {
			first = m
		}
		checks = append(checks, check)
	}
	// Not inspected in March: in the table of open gear.
	wantStatus(t, "open gear", http.StatusCreated, as(http.MethodPost, "/materials",
		map[string]any{"tag_id": "PDFPAGE-OPEN", "material_type_id": mt.ID, "initial_check_date": "2024-01-10"}, nil))
	// Gear created after the range is not open in it.
	if _, err := testDB.Exec(`UPDATE material SET created_at = '2024-01-10' WHERE organization_id = $1`, organization); err != nil {
		t.Fatal(err)
	}
	const sections = "sections=checked,open,repairs"
	openHeading := pdfCell("Nicht geprüft, 01.03.2024 bis 31.03.2024: 1")

	// Without a sign-off the fields to sign end the report, as always.
	text := reportPDF(t, token, organization, sections)
	if !strings.Contains(text, openHeading) {
		t.Fatal("want the table of open gear")
	}
	if strings.Index(text, pdfCell("Materialprüfer/in")) < strings.Index(text, openHeading) {
		t.Error("without a sign-off, the fields to sign should come after the open gear")
	}

	signedAt := time.Date(2024, 4, 2, 10, 0, 0, 0, time.UTC)
	insertSignOff(t, signedFixture(organization, signedAt, first, checks[:30]...))
	insertSignOff(t, signedFixture(organization, signedAt.Add(time.Hour), first, checks[30:]...))
	text = reportPDF(t, token, organization, sections)
	wantInPDF(t, "two sign-offs", text, "Abnahme 1, 30 Prüfungen", "Abnahme 2, 12 Prüfungen")
	wantNotInPDF(t, "two sign-offs", text, "Materialprüfer/in")
	// They sign for the inspections, not for the gear nobody inspected.
	if second := strings.Index(text, pdfCell("Abnahme 2, 12 Prüfungen")); second < 0 || second > strings.Index(text, openHeading) {
		t.Error("the sign-offs should come right after the inspections, before the open gear")
	}
}
