// Package scannable imports the inventory export of Scannable, a web app
// for PPE inspections, into an organization: its products become material
// types, its labels collections, its items gear with their latest inspection.
package scannable

import (
	"bytes"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"strings"
)

// ErrNotAnExport is returned for a file that is not a Scannable inventory
// export. Its text is meant for the user.
var ErrNotAnExport = errors.New("keine Scannable-Inventarliste")

// MaxSize is the largest file Parse reads.
const MaxSize = 10 << 20

// Row is one item of the export. The fields hold the text of the columns
// of the same name, trimmed.
type Row struct {
	// Line is the line of the file the item starts on; the header is line 1.
	Line int

	SerialNumber   string
	Status         string
	BatchNumber    string
	AlternativeID  string
	Item           string
	ID             string
	Link           string
	Product        string
	Variant        string
	PartNumber     string
	Category       string
	Manufacturer   string
	NFCAliases     string
	Labels         string
	Certification  string
	Manufactured   string // Date of Manufacture, YYYY-MM-DD
	FirstUse       string // Date of First Use
	Expiry         string // Expiry Date
	Added          string // Added To Inventory
	Result         string // Latest Inspection Result
	InspectionDate string // Latest Inspection Date
	InspectedBy    string
	Notes          string // Inspection Notes
}

// columns maps the header of the export to the fields of a Row.
var columns = map[string]func(*Row) *string{
	"serial number":            func(r *Row) *string { return &r.SerialNumber },
	"status":                   func(r *Row) *string { return &r.Status },
	"batch number":             func(r *Row) *string { return &r.BatchNumber },
	"alternative id":           func(r *Row) *string { return &r.AlternativeID },
	"item":                     func(r *Row) *string { return &r.Item },
	"id":                       func(r *Row) *string { return &r.ID },
	"link":                     func(r *Row) *string { return &r.Link },
	"product":                  func(r *Row) *string { return &r.Product },
	"variant":                  func(r *Row) *string { return &r.Variant },
	"part number":              func(r *Row) *string { return &r.PartNumber },
	"product category":         func(r *Row) *string { return &r.Category },
	"manufacturer":             func(r *Row) *string { return &r.Manufacturer },
	"nfc aliases":              func(r *Row) *string { return &r.NFCAliases },
	"labels":                   func(r *Row) *string { return &r.Labels },
	"certification":            func(r *Row) *string { return &r.Certification },
	"date of manufacture":      func(r *Row) *string { return &r.Manufactured },
	"date of first use":        func(r *Row) *string { return &r.FirstUse },
	"expiry date":              func(r *Row) *string { return &r.Expiry },
	"added to inventory":       func(r *Row) *string { return &r.Added },
	"latest inspection result": func(r *Row) *string { return &r.Result },
	"latest inspection date":   func(r *Row) *string { return &r.InspectionDate },
	"inspected by":             func(r *Row) *string { return &r.InspectedBy },
	"inspection notes":         func(r *Row) *string { return &r.Notes },
}

// required are the columns that make a file a Scannable export.
var required = []string{"serial number", "item", "latest inspection result", "latest inspection date"}

// Parse reads an export: comma-separated (semicolons are accepted too),
// with a header row, optionally starting with a byte order mark.
func Parse(r io.Reader) ([]Row, error) {
	data, err := io.ReadAll(io.LimitReader(r, MaxSize+1))
	if err != nil {
		return nil, err
	}
	if len(data) > MaxSize {
		return nil, fmt.Errorf("%w: die Datei ist größer als %d MB", ErrNotAnExport, MaxSize>>20)
	}
	data = bytes.TrimPrefix(data, []byte("\xef\xbb\xbf")) // byte order mark

	firstLine, _, _ := bytes.Cut(data, []byte("\n"))
	reader := csv.NewReader(bytes.NewReader(data))
	reader.FieldsPerRecord = -1
	reader.LazyQuotes = true
	if bytes.Count(firstLine, []byte(";")) > bytes.Count(firstLine, []byte(",")) {
		reader.Comma = ';'
	}

	header, err := reader.Read()
	if err != nil {
		return nil, fmt.Errorf("%w: die Datei hat keine Kopfzeile", ErrNotAnExport)
	}
	fields := make([]func(*Row) *string, len(header))
	found := map[string]bool{}
	for i, name := range header {
		name = strings.ToLower(strings.TrimSpace(name))
		fields[i] = columns[name]
		found[name] = true
	}
	var missing []string
	for _, name := range required {
		if !found[name] {
			missing = append(missing, name)
		}
	}
	if len(missing) > 0 {
		return nil, fmt.Errorf("%w: es fehlen die Spalten %s", ErrNotAnExport, strings.Join(missing, ", "))
	}

	var rows []Row
	for {
		record, err := reader.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("%w: %v", ErrNotAnExport, err)
		}
		if blank(record) {
			continue
		}
		line, _ := reader.FieldPos(0)
		row := Row{Line: line}
		for i, value := range record {
			if i < len(fields) && fields[i] != nil {
				*fields[i](&row) = strings.TrimSpace(value)
			}
		}
		rows = append(rows, row)
	}
	return rows, nil
}

func blank(record []string) bool {
	for _, value := range record {
		if strings.TrimSpace(value) != "" {
			return false
		}
	}
	return true
}
