package main

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/RackLog/racklog/backend/models"
	"github.com/lib/pq"
)

// signOffFixture is a sign-off to insert directly, without the API.
type signOffFixture struct {
	organization int
	title        string
	signedAt     *time.Time
	signerUserID *int
	signature    *models.Signature
	checks       []models.Check
	material     models.MaterialDetail
	// bare leaves out qualification, company and place, and chooses many types.
	bare bool
}

// insertSignOff stores the sign-off with its items and returns its ID.
func insertSignOff(t *testing.T, f signOffFixture) int {
	t.Helper()
	token := make([]byte, 16)
	rand.Read(token)
	var signature any
	if f.signature != nil {
		raw, _ := json.Marshal(f.signature)
		signature = string(raw)
	}
	qualification, company, place := "Sachkundiger für PSAgA", "Prüf & Söhne GmbH", "Würzburg"
	typeNames := []string{"Klettergurt"}
	if f.bare {
		qualification, company, place = "", "", ""
		typeNames = nil
		for i := range 15 {
			typeNames = append(typeNames, fmt.Sprintf("Bandschlinge Größe %d", i+1))
		}
	}
	var id int
	err := testDB.QueryRow(`INSERT INTO sign_offs (organization_id, token_hash, title, start_date, end_date,
			type_names, collection_names, created_by_name, expires_at, signed_at, signer_user_id,
			signed_by_member, signer_name, signer_qualification, signer_company, signer_place, signature)
		VALUES ($1, $2, $3, '2024-03-01', '2024-03-31', $4, $5, 'Test User', NOW() + INTERVAL '7 days', $6, $7,
			$7::integer IS NOT NULL, 'Jörg Müßig', $9, $10, $11, $8)
		RETURNING id`,
		f.organization, hex.EncodeToString(token), f.title,
		pq.Array(typeNames), pq.Array([]string{"Halle Süd"}),
		f.signedAt, f.signerUserID, signature, qualification, company, place).Scan(&id)
	if err != nil {
		t.Fatalf("insert sign-off: %v", err)
	}
	for i, c := range f.checks {
		_, err := testDB.Exec(`INSERT INTO sign_off_items (sign_off_id, organization_id, check_id, material_id,
				tag_id, alt_name, material_type, check_date, result, repair, checked_by_name, position)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, '', $11)`,
			id, f.organization, c.ID, f.material.ID, f.material.TagID, f.material.AltName,
			f.material.MaterialTypeName, c.Date, c.Result, c.Repair, i)
		if err != nil {
			t.Fatalf("insert sign-off item: %v", err)
		}
	}
	return id
}

// signOffGear creates gear with two inspections, newest first in Checks.
func signOffGear(t *testing.T, as func(method, path string, body, out any) int, tag string) models.MaterialDetail {
	t.Helper()
	var mt models.MaterialType
	wantStatus(t, "type", http.StatusOK, as(http.MethodPost, "/material-types", map[string]any{"name": "Klettergurt " + tag}, &mt))
	var m models.MaterialDetail
	wantStatus(t, "gear", http.StatusCreated, as(http.MethodPost, "/materials",
		map[string]any{"tag_id": tag, "alt_name": "Gurt", "material_type_id": mt.ID, "initial_check_date": "2024-03-01"}, &m))
	wantStatus(t, "repair", http.StatusCreated, as(http.MethodPost, fmt.Sprintf("/materials/%d/checks", m.ID),
		map[string]any{"result": "Passed", "repair": true, "note": "Naht genäht", "date": "2024-03-10"}, nil))
	wantStatus(t, "detail", http.StatusOK, as(http.MethodGet, fmt.Sprintf("/materials/%d", m.ID), nil, &m))
	if len(m.Checks) != 2 {
		t.Fatalf("want 2 inspections, got %d", len(m.Checks))
	}
	return m
}

func TestSignOffPDF(t *testing.T) {
	as, token, organization := reportPDFOrganization(t, "sign-off-pdf")
	m := signOffGear(t, as, "SIGNOFF-PDF-0001")
	var userID int
	if err := testDB.QueryRow(`SELECT user_id FROM memberships WHERE organization_id = $1 AND role = 'owner'`, organization).Scan(&userID); err != nil {
		t.Fatal(err)
	}

	signedAt := time.Date(2024, 4, 2, 10, 30, 0, 0, time.UTC)
	signature := &models.Signature{Strokes: [][]int{
		{50, 300, 120, 80, 200, 320, 260, 120, 330, 300, 420, 200, 520, 260, 640, 150, 760, 280, 900, 120},
		{150, 350, 850, 340},
		{950, 60},
	}}
	signed := insertSignOff(t, signOffFixture{organization: organization, title: "Abnahme März 2024",
		signedAt: &signedAt, signerUserID: &userID, signature: signature, checks: m.Checks, material: m})
	linkSigned := insertSignOff(t, signOffFixture{organization: organization, title: "Abnahme Link",
		signedAt: &signedAt, signature: signature, checks: m.Checks[:1], material: m})
	bare := insertSignOff(t, signOffFixture{organization: organization, title: "Abnahme ohne Angaben",
		signedAt: &signedAt, signerUserID: &userID, signature: signature, checks: m.Checks, material: m, bare: true})
	unsigned := insertSignOff(t, signOffFixture{organization: organization, title: "Offen", checks: m.Checks, material: m})

	for _, id := range []int{signed, linkSigned, bare} {
		rec := send(http.MethodGet, fmt.Sprintf("/sign-offs/%d/pdf", id), token, organization, nil)
		wantStatus(t, "PDF of a signed sign-off", http.StatusOK, rec.Code)
		if rec.Header().Get("Content-Type") != "application/pdf" || !bytes.HasPrefix(rec.Body.Bytes(), []byte("%PDF")) {
			t.Errorf("want a PDF, got %q", rec.Header().Get("Content-Type"))
		}
		if cd := rec.Header().Get("Content-Disposition"); !strings.HasPrefix(cd, "attachment;") || !strings.Contains(cd, ".pdf") {
			t.Errorf("want an attachment, got %q", cd)
		}
		// SIGN_OFF_PDF_DIR keeps the PDFs to look at.
		if dir := os.Getenv("SIGN_OFF_PDF_DIR"); dir != "" {
			os.WriteFile(fmt.Sprintf("%s/sign-off-%d.pdf", dir, id), rec.Body.Bytes(), 0o644)
		}
	}

	rec := send(http.MethodGet, fmt.Sprintf("/sign-offs/%d/pdf", unsigned), token, organization, nil)
	wantStatus(t, "PDF of an unsigned sign-off", http.StatusConflict, rec.Code)

	_, alienToken, alienOrganization := reportPDFOrganization(t, "sign-off-pdf-alien")
	rec = send(http.MethodGet, fmt.Sprintf("/sign-offs/%d/pdf", signed), alienToken, alienOrganization, nil)
	wantStatus(t, "PDF of another organization's sign-off", http.StatusNotFound, rec.Code)
	rec = send(http.MethodGet, "/sign-offs/999999999/pdf", token, organization, nil)
	wantStatus(t, "PDF of an unknown sign-off", http.StatusNotFound, rec.Code)
}

func TestChecksShowTheirSignOff(t *testing.T) {
	as, _, organization := reportPDFOrganization(t, "sign-off-checks")
	m := signOffGear(t, as, "SIGNOFF-CHECK-0001")
	newest, older := m.Checks[0], m.Checks[1]

	signOffOf := func() map[int]*models.CheckSignOff {
		t.Helper()
		var detail models.MaterialDetail
		wantStatus(t, "detail", http.StatusOK, as(http.MethodGet, fmt.Sprintf("/materials/%d", m.ID), nil, &detail))
		byCheck := map[int]*models.CheckSignOff{}
		for _, c := range detail.Checks {
			byCheck[c.ID] = c.SignOff
		}
		return byCheck
	}

	if got := signOffOf(); got[newest.ID] != nil || got[older.ID] != nil {
		t.Fatalf("no sign-off yet, got %+v", got)
	}

	// An unsigned sign-off sets nothing.
	insertSignOff(t, signOffFixture{organization: organization, title: "Offen", checks: []models.Check{newest}, material: m})
	if got := signOffOf(); got[newest.ID] != nil {
		t.Fatalf("an unsigned sign-off should not show, got %+v", got[newest.ID])
	}

	first := time.Date(2024, 4, 2, 10, 0, 0, 0, time.UTC)
	firstID := insertSignOff(t, signOffFixture{organization: organization, title: "Erste",
		signedAt: &first, signature: &models.Signature{Strokes: [][]int{{0, 0, 10, 10}}}, checks: []models.Check{newest}, material: m})
	got := signOffOf()
	if got[newest.ID] == nil || got[newest.ID].ID != firstID {
		t.Fatalf("want sign-off %d on the covered inspection, got %+v", firstID, got[newest.ID])
	}
	if s := got[newest.ID]; s.SignerName != "Jörg Müßig" || s.SignerCompany != "Prüf & Söhne GmbH" || !s.SignedAt.Equal(first) {
		t.Errorf("unexpected sign-off %+v", s)
	}
	if got[older.ID] != nil {
		t.Errorf("the other inspection is not covered, got %+v", got[older.ID])
	}

	// Of two signed sign-offs the newer one wins, whichever was inserted first.
	later := first.Add(48 * time.Hour)
	laterID := insertSignOff(t, signOffFixture{organization: organization, title: "Zweite",
		signedAt: &later, signature: &models.Signature{Strokes: [][]int{{0, 0, 10, 10}}}, checks: m.Checks, material: m})
	earlier := first.Add(-48 * time.Hour)
	insertSignOff(t, signOffFixture{organization: organization, title: "Frühere",
		signedAt: &earlier, signature: &models.Signature{Strokes: [][]int{{0, 0, 10, 10}}}, checks: m.Checks, material: m})
	got = signOffOf()
	for _, c := range m.Checks {
		if got[c.ID] == nil || got[c.ID].ID != laterID {
			t.Errorf("inspection %d: want the newer sign-off %d, got %+v", c.ID, laterID, got[c.ID])
		}
	}
}
