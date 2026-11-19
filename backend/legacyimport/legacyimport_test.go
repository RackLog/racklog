package legacyimport

import (
	"bytes"
	"compress/gzip"
	"strings"
	"testing"
)

const sampleDump = `--
-- PostgreSQL database dump
--

CREATE TABLE public.mandates (
    id integer NOT NULL
);

COPY public.mandates (id, name, is_default) FROM stdin;
1	Kletterwald	t
\.

COPY public.material (id, uuid, alt_name, info) FROM stdin;
` + "7\tE200ABCD\t\\N\tline one\\nline two\\tend \\\\ done\n" +
	"8\t\tSeil 3\t\n" +
	"\\.\n"

func TestReadDump(t *testing.T) {
	var zipped bytes.Buffer
	gz := gzip.NewWriter(&zipped)
	gz.Write([]byte(sampleDump))
	gz.Close()

	for name, input := range map[string][]byte{"plain": []byte(sampleDump), "gzip": zipped.Bytes()} {
		t.Run(name, func(t *testing.T) {
			dump, err := ReadDump(bytes.NewReader(input))
			if err != nil {
				t.Fatal(err)
			}
			if n := len(dump.rows("mandates")); n != 1 {
				t.Fatalf("mandates: got %d rows, want 1", n)
			}
			materials := dump.rows("material")
			if len(materials) != 2 {
				t.Fatalf("material: got %d rows, want 2", len(materials))
			}
			if _, ok := materials[0].Get("alt_name"); ok {
				t.Error(`\N should be NULL`)
			}
			if info, _ := materials[0].Get("info"); info != "line one\nline two\tend \\ done" {
				t.Errorf("info was not unescaped: %q", info)
			}
			if tag, ok := materials[1].Get("uuid"); !ok || tag != "" {
				t.Errorf("an empty field should be an empty string, not NULL: %q %v", tag, ok)
			}
			if _, ok := materials[1].Get("no_such_column"); ok {
				t.Error("a missing column should not be found")
			}
		})
	}
}

func TestReadDumpIncomplete(t *testing.T) {
	cut := sampleDump[:strings.LastIndex(sampleDump, `\.`)]
	if _, err := ReadDump(strings.NewReader(cut)); err == nil {
		t.Error("a dump that ends inside a table should be refused")
	}
}

func TestConvertProductionDate(t *testing.T) {
	cases := map[string]string{
		"03-2021":  "2021-03",
		"11/2019":  "2019-11",
		" 7-2020 ": "2020-07",
		"2022-05":  "2022-05",
		"13-2020":  "",
		"00-2020":  "",
		"2020":     "",
		"März 21":  "",
	}
	for input, want := range cases {
		got, ok := convertProductionDate(input)
		if got != want || ok != (want != "") {
			t.Errorf("convertProductionDate(%q) = %q, %v; want %q", input, got, ok, want)
		}
	}
}
