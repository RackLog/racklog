package handlers

// Choices for the PDF report beyond what it covers: which columns its tables
// show, and how a table that is too wide still fits the page.

import (
	"slices"

	"github.com/jung-kurt/gofpdf"
)

// The columns of the report that can be chosen. Tag, name and type are in
// every table; date, result and inspector only in the "Geprüft" table.
const (
	columnTag       = "tag"
	columnName      = "name"
	columnType      = "type"
	columnDate      = "date"
	columnResult    = "result"
	columnInspector = "inspector"
)

// reportColumns are the columns that can be chosen, in the order the tables
// show them.
var reportColumns = []string{columnTag, columnName, columnType, columnDate, columnResult, columnInspector}

// defaultReportColumns are the columns of the report as it always was.
var defaultReportColumns = []string{columnTag, columnName, columnType, columnDate, columnResult}

// Keys of columns that are always shown.
const (
	// columnSignOff names the sign-off that covers an inspection.
	columnSignOff = "sign-off"
	// columnLastCheck is the last inspection of gear that was not inspected.
	columnLastCheck = "last-check"
	// columnCount and columnLastRepair are in the table of repairs.
	columnCount      = "count"
	columnLastRepair = "last-repair"
)

// checkedColumns are the columns of a row of checkedReportRow, and
// checkedReportHeaders their headers.
var (
	checkedColumns       = []string{columnTag, columnName, columnType, columnDate, columnResult, columnInspector}
	checkedReportHeaders = append(slices.Clone(checkedHeaders), "Prüfer/in")
)

// reportTable is a table of the report before its columns are chosen:
// keys[i] names headers[i] and the i-th cell of every row. A column whose
// key is not in reportColumns is always shown.
type reportTable struct {
	keys    []string
	headers []string
	rows    [][]string
}

// pick returns the headers and rows of the columns opts wants.
func (t reportTable) pick(opts reportOptions) ([]string, [][]string) {
	var keep []int
	for i, key := range t.keys {
		if !slices.Contains(reportColumns, key) || opts.hasColumn(key) {
			keep = append(keep, i)
		}
	}
	headers := make([]string, len(keep))
	for j, i := range keep {
		headers[j] = t.headers[i]
	}
	rows := make([][]string, len(t.rows))
	for r, row := range t.rows {
		picked := make([]string, len(keep))
		for j, i := range keep {
			picked[j] = row[i]
		}
		rows[r] = picked
	}
	return headers, rows
}

// maxTableWidth is the width of an A4 page less its margins, in mm.
const maxTableWidth = 180.0

// fitColumnWidths narrows the widest columns, all to the same width, until
// the table is no wider than max. Columns already narrower stay as they are.
func fitColumnWidths(widths []float64, max float64) []float64 {
	total := 0.0
	for _, w := range widths {
		total += w
	}
	if total <= max {
		return widths
	}
	sorted := slices.Clone(widths)
	slices.Sort(sorted)
	rest := max
	limit := 0.0
	for i, w := range sorted {
		n := float64(len(sorted) - i)
		if w*n >= rest {
			limit = rest / n
			break
		}
		rest -= w
	}
	fitted := make([]float64, len(widths))
	for i, w := range widths {
		fitted[i] = min(w, limit)
	}
	return fitted
}

// cellEllipsis is "…" in cp1252, the encoding of the PDF fonts.
const cellEllipsis = "\x85"

// fitCell shortens text, already in the encoding of the PDF fonts, with an
// ellipsis until it fits width in the current font.
func fitCell(pdf *gofpdf.Fpdf, text string, width float64) string {
	// The widths of the columns are measured from their text; rounding
	// must not cut what was measured to fit.
	const tolerance = 0.01
	if pdf.GetStringWidth(text) <= width+tolerance {
		return text
	}
	// cp1252 has one byte per character.
	for len(text) > 0 && pdf.GetStringWidth(text+cellEllipsis) > width {
		text = text[:len(text)-1]
	}
	return text + cellEllipsis
}
