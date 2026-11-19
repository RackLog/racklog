// Package legacyimport brings the data of an RFIDmanager installation, the
// predecessor of RackLog, into a RackLog database. It reads a plain SQL dump
// made with pg_dump and adds every mandate as a new organization, next to
// whatever the database already holds.
package legacyimport

import (
	"bufio"
	"compress/gzip"
	"fmt"
	"io"
	"regexp"
	"strings"
)

// Table is the data of one COPY block of the dump.
type Table struct {
	columns map[string]int
	Rows    []Row
}

// Row is one line of a COPY block. A nil field is SQL NULL.
type Row struct {
	table  *Table
	fields []*string
}

// Dump holds the tables of a dump by name, without the schema prefix.
type Dump map[string]*Table

var copyHeader = regexp.MustCompile(`^COPY (?:\w+\.)?"?(\w+)"? \((.*)\) FROM stdin;$`)

// ReadDump parses the COPY blocks of a plain-format pg_dump. Everything else
// in the dump, such as the old schema, is ignored. Gzip is detected.
func ReadDump(r io.Reader) (Dump, error) {
	br := bufio.NewReader(r)
	if magic, err := br.Peek(2); err == nil && magic[0] == 0x1f && magic[1] == 0x8b {
		gz, err := gzip.NewReader(br)
		if err != nil {
			return nil, fmt.Errorf("reading gzip: %w", err)
		}
		defer gz.Close()
		br = bufio.NewReader(gz)
	}

	dump := Dump{}
	var current *Table
	for lineNo := 1; ; lineNo++ {
		line, err := br.ReadString('\n')
		if err != nil && err != io.EOF {
			return nil, fmt.Errorf("reading dump: %w", err)
		}
		atEOF := err == io.EOF
		line = strings.TrimSuffix(strings.TrimSuffix(line, "\n"), "\r")

		switch {
		case current == nil:
			if m := copyHeader.FindStringSubmatch(line); m != nil {
				current = &Table{columns: map[string]int{}}
				for i, name := range strings.Split(m[2], ",") {
					current.columns[strings.Trim(strings.TrimSpace(name), `"`)] = i
				}
				dump[m[1]] = current
			}
		case line == `\.`:
			current = nil
		case atEOF && line == "":
			// handled below
		default:
			parts := strings.Split(line, "\t")
			if len(parts) != len(current.columns) {
				return nil, fmt.Errorf("line %d: expected %d fields, found %d", lineNo, len(current.columns), len(parts))
			}
			fields := make([]*string, len(parts))
			for i, part := range parts {
				if part == `\N` {
					continue
				}
				value := unescape(part)
				fields[i] = &value
			}
			current.Rows = append(current.Rows, Row{table: current, fields: fields})
		}

		if atEOF {
			break
		}
	}
	if current != nil {
		return nil, fmt.Errorf("the dump ends in the middle of a table, it is incomplete")
	}
	return dump, nil
}

// unescape reverses the escaping of PostgreSQL's COPY text format.
func unescape(field string) string {
	if !strings.Contains(field, `\`) {
		return field
	}
	var b strings.Builder
	for i := 0; i < len(field); i++ {
		c := field[i]
		if c != '\\' || i == len(field)-1 {
			b.WriteByte(c)
			continue
		}
		i++
		switch field[i] {
		case 'n':
			b.WriteByte('\n')
		case 't':
			b.WriteByte('\t')
		case 'r':
			b.WriteByte('\r')
		case 'b':
			b.WriteByte('\b')
		case 'f':
			b.WriteByte('\f')
		case 'v':
			b.WriteByte('\v')
		default: // `\\` and anything else stand for the character itself
			b.WriteByte(field[i])
		}
	}
	return b.String()
}

// rows returns the rows of a table, none if the dump does not have it.
func (d Dump) rows(table string) []Row {
	if t := d[table]; t != nil {
		return t.Rows
	}
	return nil
}

// Get returns a field, and false if it is NULL or the column does not exist.
func (r Row) Get(column string) (string, bool) {
	i, ok := r.table.columns[column]
	if !ok || r.fields[i] == nil {
		return "", false
	}
	return *r.fields[i], true
}

// nullable returns a field as a query argument: nil for NULL.
func (r Row) nullable(column string) any {
	if v, ok := r.Get(column); ok {
		return v
	}
	return nil
}
