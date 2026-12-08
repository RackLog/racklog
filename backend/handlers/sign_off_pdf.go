package handlers

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/RackLog/racklog/backend/models"
	"github.com/go-chi/chi/v5"
	"github.com/jung-kurt/gofpdf"
	"github.com/lib/pq"
)

// SignOffPDF sends the PDF of a signed sign-off (GET /sign-offs/{id}/pdf).
func SignOffPDF(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		id, err := strconv.Atoi(chi.URLParam(r, "id"))
		if err != nil {
			http.Error(w, "invalid id", http.StatusBadRequest)
			return
		}

		var s signedSignOff
		var startDate, endDate time.Time
		var signedAt sql.NullTime
		var signature []byte
		err = db.QueryRowContext(r.Context(), `SELECT title, start_date, end_date, type_names, collection_names,
				signed_at, signed_by_member, signer_name, signer_qualification, signer_company, signer_place, signature
			FROM sign_offs WHERE id = $1 AND organization_id = $2`, id, organizationID).
			Scan(&s.Title, &startDate, &endDate, pq.Array(&s.TypeNames), pq.Array(&s.CollectionNames),
				&signedAt, &s.ByMember, &s.SignerName, &s.SignerQualification, &s.SignerCompany, &s.SignerPlace, &signature)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "sign-off not found", http.StatusNotFound)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}
		if !signedAt.Valid {
			http.Error(w, "not signed yet", http.StatusConflict)
			return
		}
		s.StartDate, s.EndDate, s.SignedAt = startDate, endDate, signedAt.Time
		if len(signature) > 0 {
			var sig models.Signature
			if err := json.Unmarshal(signature, &sig); err != nil {
				serverError(w, r, fmt.Errorf("reading the signature of sign-off %d: %w", id, err))
				return
			}
			s.Signature = &sig
		}

		rows, err := db.QueryContext(r.Context(), `SELECT tag_id, alt_name, material_type, check_date, result, repair
			FROM sign_off_items WHERE sign_off_id = $1 AND organization_id = $2
			ORDER BY position, id`, id, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer rows.Close()
		for rows.Next() {
			var item models.SignOffItem
			if err := rows.Scan(&item.TagID, &item.AltName, &item.MaterialType, &item.CheckDate, &item.Result, &item.Repair); err != nil {
				serverError(w, r, err)
				return
			}
			s.Items = append(s.Items, item)
		}
		if err := rows.Err(); err != nil {
			serverError(w, r, err)
			return
		}
		rows.Close()

		pdfBytes, err := signOffPDFBytes(s)
		if err != nil {
			serverError(w, r, err)
			return
		}

		safeTitle := strings.NewReplacer(" ", "-", `"`, "").Replace(s.Title)
		w.Header().Set("Content-Type", "application/pdf")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"%s.pdf\"", safeTitle))
		w.Header().Set("Content-Length", strconv.Itoa(len(pdfBytes)))
		w.Write(pdfBytes)
	}
}

// signedSignOff is what the PDF of a sign-off shows.
type signedSignOff struct {
	Title               string
	StartDate, EndDate  time.Time
	TypeNames           []string
	CollectionNames     []string
	Items               []models.SignOffItem
	SignedAt            time.Time
	SignerName          string
	SignerQualification string
	SignerCompany       string
	SignerPlace         string
	// ByMember is true when a member signed with their account.
	ByMember  bool
	Signature *models.Signature
}

// signOffPDFBytes renders a signed sign-off: the inspections it covers in
// the columns of the "Geprüft" table of the report, then who signed it, with
// the drawn signature.
func signOffPDFBytes(s signedSignOff) ([]byte, error) {
	pdf, tr := newReportPDF(s.Title)

	heading := []string{fmt.Sprintf("Geprüft, %s bis %s: %d",
		s.StartDate.Format("02.01.2006"), s.EndDate.Format("02.01.2006"), len(s.Items))}
	if len(s.TypeNames) > 0 {
		heading = append(heading, wrapNames(pdf, tr, "Material Varianten: ", s.TypeNames)...)
	}
	if len(s.CollectionNames) > 0 {
		heading = append(heading, wrapNames(pdf, tr, "Sammlungen: ", s.CollectionNames)...)
	}
	rows := make([][]string, len(s.Items))
	for i, item := range s.Items {
		rows[i] = checkedRow(item.TagID, item.AltName, item.MaterialType, item.CheckDate, item.Result, item.Repair)
	}
	drawReportTable(pdf, tr, heading, checkedHeaders, rows, nil)

	drawSignOffSignature(pdf, tr, s)
	return reportPDFBytes(pdf)
}

// wrapNames lists the names after the label in lines that fit the page in
// the font of the heading lines below the first.
func wrapNames(pdf *gofpdf.Fpdf, tr func(string) string, label string, names []string) []string {
	const maxWidth = 180.0
	pdf.SetFont("Arial", "", 9)
	var lines []string
	line := label
	for i, name := range names {
		if i < len(names)-1 {
			name += ","
		}
		next := line + " " + name
		if line == label {
			next = line + name
		}
		if line != label && pdf.GetStringWidth(tr(next)) > maxWidth {
			lines = append(lines, line)
			line = name
			continue
		}
		line = next
	}
	return append(lines, line)
}

// Size of the field for the drawn signature, in mm; the strokes are
// scaled from their box of 1000 × 400 into it.
const (
	pdfSignatureWidth  = 70.0
	pdfSignatureHeight = 28.0
)

// drawSignOffSignature prints who signed the sign-off, where and when, and
// the drawn signature below the table.
func drawSignOffSignature(pdf *gofpdf.Fpdf, tr func(string) string, s signedSignOff) {
	const pageBottom = 282.0 // 297 - 15 (footer margin)
	const lineHeight = 6.0
	const labelWidth = 35.0
	leftMargin, _, rightMargin, _ := pdf.GetMargins()
	valueWidth := 210 - leftMargin - rightMargin - labelWidth

	// Heading, four lines, the signature with its label and the note.
	required := 10 + 4*lineHeight + 4 + pdfSignatureHeight + 6 + 8
	y := pdf.GetY() + 12
	if y+required > pageBottom {
		pdf.AddPage()
		y = 35
	}

	pdf.SetXY(leftMargin, y)
	pdf.SetFont("Arial", "B", 11)
	pdf.CellFormat(0, 8, tr("Abgenommen von"), "", 1, "L", false, 0, "")
	pdf.Ln(2)

	place := s.SignedAt.Format("02.01.2006")
	if p := strings.TrimSpace(s.SignerPlace); p != "" {
		place = p + ", " + place
	}
	lines := [][2]string{
		{"Name", s.SignerName},
		{"Qualifikation", s.SignerQualification},
		{"Firma", s.SignerCompany},
		{"Ort, Datum", place},
	}
	for _, line := range lines {
		// Qualification and company are optional.
		if strings.TrimSpace(line[1]) == "" && line[0] != "Name" {
			continue
		}
		pdf.SetX(leftMargin)
		pdf.SetFont("Arial", "B", 10)
		pdf.CellFormat(labelWidth, lineHeight, tr(line[0]+":"), "", 0, "L", false, 0, "")
		pdf.SetFont("Arial", "", 10)
		pdf.MultiCell(valueWidth, lineHeight, tr(strings.TrimSpace(line[1])), "", "L", false)
	}

	// A long name or company may have wrapped onto more lines.
	if pdf.GetY()+4+pdfSignatureHeight+6+8 > pageBottom {
		pdf.AddPage()
		pdf.SetY(35)
	}
	sigX := leftMargin + labelWidth
	sigY := pdf.GetY() + 4
	pdf.SetXY(leftMargin, sigY+pdfSignatureHeight-lineHeight)
	pdf.SetFont("Arial", "B", 10)
	pdf.CellFormat(labelWidth, lineHeight, tr("Unterschrift:"), "", 0, "L", false, 0, "")
	if s.Signature != nil {
		drawSignature(pdf, *s.Signature, sigX, sigY, pdfSignatureWidth, pdfSignatureHeight)
	}
	pdf.Line(sigX, sigY+pdfSignatureHeight+0.5, sigX+pdfSignatureWidth, sigY+pdfSignatureHeight+0.5)

	how := "Über einen Abnahme-Link abgezeichnet"
	if s.ByMember {
		how = "Mit dem RackLog-Konto abgezeichnet"
	}
	pdf.SetXY(leftMargin, sigY+pdfSignatureHeight+4)
	pdf.SetFont("Arial", "I", 8)
	pdf.CellFormat(0, 5, tr(how), "", 1, "L", false, 0, "")
}

// drawSignature draws the strokes of a signature as lines, scaled from
// their box of 1000 × 400 into the field at x, y of w × h mm. A stroke of a
// single point becomes a dot.
func drawSignature(pdf *gofpdf.Fpdf, sig models.Signature, x, y, w, h float64) {
	scale := min(w/1000, h/400)
	point := func(stroke []int, i int) (float64, float64) {
		px := min(max(stroke[2*i], 0), 1000)
		py := min(max(stroke[2*i+1], 0), 400)
		return x + float64(px)*scale, y + float64(py)*scale
	}

	lineWidth := pdf.GetLineWidth()
	pdf.SetLineWidth(0.4)
	pdf.SetLineCapStyle("round")
	pdf.SetLineJoinStyle("round")
	for _, stroke := range sig.Strokes {
		n := len(stroke) / 2
		switch n {
		case 0:
			continue
		case 1:
			px, py := point(stroke, 0)
			pdf.Circle(px, py, 0.2, "F")
		default:
			px, py := point(stroke, 0)
			pdf.MoveTo(px, py)
			for i := 1; i < n; i++ {
				px, py = point(stroke, i)
				pdf.LineTo(px, py)
			}
			pdf.DrawPath("D")
		}
	}
	pdf.SetLineWidth(lineWidth)
	pdf.SetLineCapStyle("butt")
	pdf.SetLineJoinStyle("miter")
}
