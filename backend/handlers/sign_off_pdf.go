package handlers

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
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

		s, err := readSignedSignOff(r.Context(), db, id, organizationID)
		if errors.Is(err, errSignOffNotFound) {
			http.Error(w, "sign-off not found", http.StatusNotFound)
			return
		}
		if errors.Is(err, errSignOffNotSigned) {
			http.Error(w, "not signed yet", http.StatusConflict)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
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

		logo, err := readReportLogo(r.Context(), db, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		pdfBytes, err := signOffPDFBytes(s, logo)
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

var errSignOffNotSigned = errors.New("sign-off not signed yet")

// readSignedSignOff reads what the PDFs show of a sign-off, without the
// inspections it covers: errSignOffNotFound when the organization has no
// such sign-off, errSignOffNotSigned when it is not signed yet.
func readSignedSignOff(ctx context.Context, db *sql.DB, id, organizationID int) (signedSignOff, error) {
	s := signedSignOff{ID: id}
	var signedAt sql.NullTime
	var signature []byte
	err := db.QueryRowContext(ctx, `SELECT title, start_date, end_date, type_names, collection_names,
			signed_at, signed_by_member, signer_name, signer_qualification, signer_company, signer_place, signature
		FROM sign_offs WHERE id = $1 AND organization_id = $2`, id, organizationID).
		Scan(&s.Title, &s.StartDate, &s.EndDate, pq.Array(&s.TypeNames), pq.Array(&s.CollectionNames),
			&signedAt, &s.ByMember, &s.SignerName, &s.SignerQualification, &s.SignerCompany, &s.SignerPlace, &signature)
	if errors.Is(err, sql.ErrNoRows) {
		return s, errSignOffNotFound
	}
	if err != nil {
		return s, err
	}
	if !signedAt.Valid {
		return s, errSignOffNotSigned
	}
	s.SignedAt = signedAt.Time
	if len(signature) > 0 {
		var sig models.Signature
		if err := json.Unmarshal(signature, &sig); err != nil {
			return s, fmt.Errorf("reading the signature of sign-off %d: %w", id, err)
		}
		s.Signature = &sig
	}
	return s, nil
}

// signedSignOff is what the PDF of a sign-off shows.
type signedSignOff struct {
	ID                  int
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
func signOffPDFBytes(s signedSignOff, logo *reportLogo) ([]byte, error) {
	pdf, tr := newReportPDF(s.Title, logo)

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

	drawSignOffSignature(pdf, tr, s, "Abgenommen von")
	return reportPDFBytes(pdf)
}

// reportSignOff is a signed sign-off that covers inspections of a report.
type reportSignOff struct {
	signedSignOff
	// count is how many inspections of the report it covers.
	count int
}

// reportSignOffs finds the signed sign-offs that cover the inspections of a
// report, for each inspection the newest one, as the gear page shows it.
// They come oldest signature first; covering[i] is the number, from 1, of
// the one that covers checkIDs[i], or 0 for none.
func reportSignOffs(ctx context.Context, db *sql.DB, organizationID int, checkIDs []int) ([]reportSignOff, []int, error) {
	byCheck, err := signOffsOfChecks(ctx, db, organizationID, checkIDs)
	if err != nil {
		return nil, nil, err
	}
	var ids []int
	for _, s := range byCheck {
		if !slices.Contains(ids, s.ID) {
			ids = append(ids, s.ID)
		}
	}
	var signOffs []reportSignOff
	for _, id := range ids {
		s, err := readSignedSignOff(ctx, db, id, organizationID)
		// Deleted in the meantime: its inspections count as not signed off.
		if errors.Is(err, errSignOffNotFound) || errors.Is(err, errSignOffNotSigned) {
			continue
		}
		if err != nil {
			return nil, nil, err
		}
		signOffs = append(signOffs, reportSignOff{signedSignOff: s})
	}
	slices.SortFunc(signOffs, func(a, b reportSignOff) int {
		if c := a.SignedAt.Compare(b.SignedAt); c != 0 {
			return c
		}
		return a.ID - b.ID
	})
	number := make(map[int]int, len(signOffs))
	for i, s := range signOffs {
		number[s.ID] = i + 1
	}
	covering := make([]int, len(checkIDs))
	for i, checkID := range checkIDs {
		if s := byCheck[checkID]; s != nil && number[s.ID] > 0 {
			covering[i] = number[s.ID]
			signOffs[covering[i]-1].count++
		}
	}
	return signOffs, covering, nil
}

// signOffCells are the cells of the column that numbers the sign-off of each
// inspection of a report, as covering from reportSignOffs does, with
// signOffs sign-offs. It is nil when the report needs no such column: when
// no sign-off covers an inspection, or one covers them all.
func signOffCells(covering []int, signOffs int) []string {
	if signOffs == 0 || signOffs == 1 && !slices.Contains(covering, 0) {
		return nil
	}
	cells := make([]string, len(covering))
	for i, n := range covering {
		if n > 0 {
			cells[i] = strconv.Itoa(n)
		}
	}
	return cells
}

// drawReportSignatures ends a report with its signature: the sign-offs of
// its inspections, numbered when there are several or when uncovered
// inspections are not signed off, and empty fields to sign when there is no
// sign-off or uncovered is not 0.
func drawReportSignatures(pdf *gofpdf.Fpdf, tr func(string) string, signOffs []reportSignOff, uncovered int) {
	if len(signOffs) == 0 {
		drawEmptySignature(pdf, tr, "")
		return
	}
	if len(signOffs) == 1 && uncovered == 0 {
		drawSignOffSignature(pdf, tr, signOffs[0].signedSignOff, "Abgenommen von")
		return
	}
	for i, s := range signOffs {
		drawSignOffSignature(pdf, tr, s.signedSignOff, fmt.Sprintf("Abnahme %d, %s", i+1, inspectionCount(s.count)))
	}
	if uncovered > 0 {
		drawEmptySignature(pdf, tr, "Ohne Abnahme, "+inspectionCount(uncovered))
	}
}

// inspectionCount says "1 Prüfung" or "n Prüfungen".
func inspectionCount(n int) string {
	if n == 1 {
		return "1 Prüfung"
	}
	return fmt.Sprintf("%d Prüfungen", n)
}

// drawEmptySignature draws three fields to sign by hand: inspector, place
// and date, signature. Without a caption they keep the room below the
// tables the report always had; a caption heads them.
func drawEmptySignature(pdf *gofpdf.Fpdf, tr func(string) string, caption string) {
	const pageBottom = 282.0 // 297 - 15 (footer margin)
	const gap = 30.0         // room to sign above the lines
	const lineHeight = 6.0
	const textHeight = 3.0
	leftMargin, _, rightMargin, _ := pdf.GetMargins()

	if caption == "" {
		pdf.Ln(30)
		if pdf.GetY()+gap+lineHeight+textHeight > pageBottom {
			pdf.AddPage()
		}
		pdf.Ln(gap)
	} else {
		const captionHeight = 8.0
		pdf.Ln(12)
		if pdf.GetY()+captionHeight+gap+lineHeight+textHeight > pageBottom {
			pdf.AddPage()
			pdf.SetY(35)
		}
		pdf.SetX(leftMargin)
		pdf.SetFont("Arial", "B", 11)
		pdf.CellFormat(0, captionHeight, tr(caption), "", 1, "L", false, 0, "")
		pdf.SetFont("Arial", "", 8)
		pdf.Ln(gap - captionHeight)
	}

	const boxGap = 5.0
	pageWidth := 210.0 - leftMargin - rightMargin
	width := (pageWidth - 2*boxGap) / 3.0
	y := pdf.GetY()
	labels := []string{tr("Materialprüfer/in"), tr("Ort, Datum"), tr("Unterschrift")}
	for i, label := range labels {
		x := leftMargin + float64(i)*(width+boxGap)
		pdf.SetXY(x, y)
		pdf.CellFormat(width, lineHeight, "", "T", 0, "C", false, 0, "")
		pdf.SetXY(x, y+lineHeight)
		pdf.CellFormat(width, textHeight, label, "", 0, "C", false, 0, "")
	}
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
// the drawn signature below the table, under the heading.
func drawSignOffSignature(pdf *gofpdf.Fpdf, tr func(string) string, s signedSignOff, heading string) {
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
	pdf.CellFormat(0, 8, tr(heading), "", 1, "L", false, 0, "")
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
