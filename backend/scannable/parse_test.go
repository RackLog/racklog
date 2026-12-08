package scannable

import (
	"errors"
	"strings"
	"testing"
	"unicode/utf8"
)

const header = "Serial Number,Status,Batch Number,Alternative ID,Item,ID,Link,Product,Variant,Part Number,Product Category,Manufacturer,NFC Aliases,Other Aliases,Folder,Labels,Assigned To,SWL,Certification,Purchase Order,Date of Manufacture,Date of First Use,Expiry Date,Added To Inventory,Latest Inspection Result,Latest Inspection Date,Inspected By,Next Inspection Due,Inspection Notes\n"

func TestParse(t *testing.T) {
	file := "\xef\xbb\xbf" + header +
		`SN-1,Safe,0219,HMS 1,Testkarabiner (TK1),abc123,https://app.scannable.io/abc123,Testkarabiner,Testkarabiner,TK1,"Carabiners / Connectors",Testwerk,,,,Seilgarten,,,"EN 362, EN 12275",,2021-05-01,,,2025-07-05,Passed,2025-07-05,Erika Muster,,` + "\n" +
		"\n" +
		`,,,,"Zweites
Teil",def456,,,,,,,,,,,,,,,,,,,No Result,,,,` + "\n"

	rows, err := Parse(strings.NewReader(file))
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 {
		t.Fatalf("want 2 rows without the blank line, got %d", len(rows))
	}
	first := rows[0]
	if first.Line != 2 || first.SerialNumber != "SN-1" || first.Item != "Testkarabiner (TK1)" ||
		first.Category != "Carabiners / Connectors" || first.Certification != "EN 362, EN 12275" ||
		first.Labels != "Seilgarten" || first.InspectedBy != "Erika Muster" || first.Result != "Passed" {
		t.Errorf("first row read wrong: %+v", first)
	}
	if second := rows[1]; second.Line != 4 || second.Item != "Zweites\nTeil" || second.Result != "No Result" {
		t.Errorf("second row read wrong: %+v", second)
	}
}

func TestParseSemicolons(t *testing.T) {
	file := strings.ReplaceAll(header, ",", ";") + "SN-1;Safe;;;Teil;x1;;;;;;;;;;;;;;;;;;;Passed;2025-01-02;;;\n"
	rows, err := Parse(strings.NewReader(file))
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].SerialNumber != "SN-1" || rows[0].InspectionDate != "2025-01-02" {
		t.Errorf("semicolon file read wrong: %+v", rows)
	}
}

func TestParseRefusesOtherFiles(t *testing.T) {
	for name, file := range map[string]string{
		"racklog csv": "tag_id;alt_name;date\n04A1B2C3D4E5F6;HMS 1;17.03.2025\n",
		"empty":       "",
	} {
		if _, err := Parse(strings.NewReader(file)); !errors.Is(err, ErrNotAnExport) {
			t.Errorf("%s: want ErrNotAnExport, got %v", name, err)
		}
	}
}

func TestCategory(t *testing.T) {
	for scannable, want := range map[string]string{
		"Carabiners / Connectors":                  "connector",
		"Quicklinks / Maillons":                    "connector",
		"Ascenders, Rope Clamps/Grabs":             "ascender",
		"Ropes - Prusiks, Friction Hitches, Blocs": "rope",
		"Slings":             "sling",
		"Harness Components": "harness",
		"Energy Absorbers":   "lanyard",
		"Fall Arresters":     "fall_arrester",
		"Spurs":              "other",
		"":                   "",
	} {
		if got := category(scannable); got != want {
			t.Errorf("category(%q) = %q, want %q", scannable, got, want)
		}
	}
}

func TestJoinInfoKeepsTheLink(t *testing.T) {
	link := "https://app.scannable.io/abc123"
	info := joinInfo([]string{strings.Repeat("x", 600)}, link)
	if utf8.RuneCountInString(info) > 500 || !strings.HasSuffix(info, "Scannable "+link) {
		t.Errorf("want at most 500 characters ending in the link, got %d: …%s", utf8.RuneCountInString(info), info[len(info)-40:])
	}
	if got := joinInfo(nil, link); got != "Scannable "+link {
		t.Errorf("want only the link, got %q", got)
	}
}

func TestLabelHidesControlCharacters(t *testing.T) {
	r := Row{Item: "Teil", SerialNumber: "0140285451719376210287087\x1d112405009100"}
	if got := label(&r); got != "Teil · SN 0140285451719376210287087 112405009100" {
		t.Errorf("label = %q", got)
	}
}
