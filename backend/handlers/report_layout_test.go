package handlers

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"math"
	"net/http/httptest"
	"slices"
	"testing"

	"github.com/jung-kurt/gofpdf"
)

func TestParseReportOptionsColumns(t *testing.T) {
	cases := []struct {
		query     string
		columns   []string
		notes     bool
		signature bool
	}{
		{"", nil, true, true},
		{"columns=inspector,tag,date", []string{columnTag, columnDate, columnInspector}, true, true},
		{"columns=tag,tag,%20name%20", []string{columnTag, columnName}, true, true},
		// None known: the columns as always.
		{"columns=colour", nil, true, true},
		{"notes=off&signature=off", nil, false, false},
		{"notes=on&signature=", nil, true, true},
	}
	for _, c := range cases {
		opts := parseReportOptions(httptest.NewRequest("GET", "/export/pdf?"+c.query, nil))
		if !slices.Equal(opts.columns, c.columns) {
			t.Errorf("%q: want columns %v, got %v", c.query, c.columns, opts.columns)
		}
		if opts.noNotes == c.notes || opts.noSignature == c.signature {
			t.Errorf("%q: want notes %v and signature %v, got %+v", c.query, c.notes, c.signature, opts)
		}
	}
}

func TestReportTablePick(t *testing.T) {
	table := reportTable{
		keys:    append(slices.Clone(checkedColumns), columnSignOff),
		headers: append(slices.Clone(checkedReportHeaders), "Abnahme"),
		rows:    [][]string{{"TAG-1", "Gurt", "Klettergurt", "01.03.2024 10:00", "Bestanden", "Anna", "1"}},
	}

	headers, rows := table.pick(reportOptions{})
	wantHeaders := []string{"Tag-ID", "Alter Name", "Material Variante", "Zeitpunkt der Kontrolle", "Ergebnis", "Abnahme"}
	if !slices.Equal(headers, wantHeaders) {
		t.Errorf("default columns: want %v, got %v", wantHeaders, headers)
	}
	if !slices.Equal(rows[0], []string{"TAG-1", "Gurt", "Klettergurt", "01.03.2024 10:00", "Bestanden", "1"}) {
		t.Errorf("default row: got %v", rows[0])
	}

	headers, rows = table.pick(reportOptions{columns: []string{columnTag, columnInspector}})
	if !slices.Equal(headers, []string{"Tag-ID", "Prüfer/in", "Abnahme"}) || !slices.Equal(rows[0], []string{"TAG-1", "Anna", "1"}) {
		t.Errorf("chosen columns: got %v and %v", headers, rows[0])
	}

	// The other tables keep their own columns.
	open := reportTable{
		keys:    []string{columnTag, columnName, columnType, columnLastCheck},
		headers: []string{"Tag-ID", "Name", "Material Variante", "Letzte Prüfung"},
		rows:    [][]string{{"TAG-2", "", "Seil", "nie"}},
	}
	headers, rows = open.pick(reportOptions{columns: []string{columnType, columnResult}})
	if !slices.Equal(headers, []string{"Material Variante", "Letzte Prüfung"}) || !slices.Equal(rows[0], []string{"Seil", "nie"}) {
		t.Errorf("open table: got %v and %v", headers, rows[0])
	}
}

func TestFitColumnWidths(t *testing.T) {
	near := func(a, b float64) bool { return math.Abs(a-b) < 1e-9 }
	sum := func(widths []float64) (total float64) {
		for _, w := range widths {
			total += w
		}
		return total
	}

	if got := fitColumnWidths([]float64{40, 30, 50}, 180, -1); !slices.Equal(got, []float64{40, 30, 50}) {
		t.Errorf("a table that fits stays: got %v", got)
	}

	got := fitColumnWidths([]float64{20, 90, 30, 80}, 180, -1)
	// 20 and 30 stay; the two wide ones share the rest.
	if !near(got[0], 20) || !near(got[2], 30) || !near(got[1], 65) || !near(got[3], 65) {
		t.Errorf("want [20 65 30 65], got %v", got)
	}
	if !near(sum(got), 180) {
		t.Errorf("want 180 in all, got %v", sum(got))
	}

	got = fitColumnWidths([]float64{100, 100, 100}, 180, -1)
	if !near(got[0], 60) || !near(got[1], 60) || !near(got[2], 60) {
		t.Errorf("equal columns share equally: got %v", got)
	}

	// The kept column stays while the others can give way.
	got = fitColumnWidths([]float64{45, 20, 140, 25, 20, 45}, 180, 0)
	if !near(got[0], 45) || !near(got[1], 20) || !near(got[2], 35) || !near(got[3], 25) || !near(got[4], 20) || !near(got[5], 35) {
		t.Errorf("want [45 20 35 25 20 35], got %v", got)
	}
	// Not when they would get too narrow: then all give way.
	got = fitColumnWidths([]float64{160, 100, 100}, 180, 0)
	if !near(got[0], 60) || !near(got[1], 60) || !near(got[2], 60) {
		t.Errorf("a kept column too wide gives way too: got %v", got)
	}
	got = fitColumnWidths([]float64{200}, 180, 0)
	if len(got) != 1 || !near(got[0], 180) {
		t.Errorf("a single column: got %v", got)
	}
}

func TestFitCell(t *testing.T) {
	pdf := gofpdf.New("P", "mm", "A4", "")
	pdf.SetFont("Arial", "", 8)
	text := "A long name of a material type that does not fit"
	width := pdf.GetStringWidth(text)
	if got := fitCell(pdf, text, width); got != text {
		t.Errorf("text as wide as the cell stays: got %q", got)
	}
	got := fitCell(pdf, text, width/2)
	if len(got) >= len(text) || got[len(got)-1:] != cellEllipsis || pdf.GetStringWidth(got) > width/2 {
		t.Errorf("want a shorter text with an ellipsis within %.1f mm, got %q", width/2, got)
	}
}

func TestSignOffCells(t *testing.T) {
	cases := []struct {
		what     string
		covering []int
		signOffs int
		want     []string
	}{
		{"no sign-off", []int{0, 0}, 0, nil},
		{"one sign-off for all", []int{1, 1, 1}, 1, nil},
		{"one sign-off for some", []int{1, 0, 1}, 1, []string{"1", "", "1"}},
		{"two sign-offs", []int{2, 1, 2}, 2, []string{"2", "1", "2"}},
	}
	for _, c := range cases {
		if got := signOffCells(c.covering, c.signOffs); !slices.Equal(got, c.want) {
			t.Errorf("%s: want %q, got %q", c.what, c.want, got)
		}
	}
}

func TestFitLogo(t *testing.T) {
	cases := []struct {
		width, height int
		w, h          float64
	}{
		{700, 100, 35, 5},  // wide: the width limits
		{100, 100, 16, 16}, // square: the height limits
		{100, 400, 4, 16},  // tall
		{0, 100, 0, 0},
	}
	for _, c := range cases {
		w, h := fitLogo(c.width, c.height)
		if math.Abs(w-c.w) > 1e-9 || math.Abs(h-c.h) > 1e-9 {
			t.Errorf("%d × %d: want %.1f × %.1f mm, got %.1f × %.1f", c.width, c.height, c.w, c.h, w, h)
		}
	}
}

func TestNormalizeLogo(t *testing.T) {
	encode := func(img image.Image, asJPEG bool) []byte {
		var buf bytes.Buffer
		var err error
		if asJPEG {
			err = jpeg.Encode(&buf, img, nil)
		} else {
			err = png.Encode(&buf, img)
		}
		if err != nil {
			t.Fatal(err)
		}
		return buf.Bytes()
	}

	// 16 bits per channel, with a transparent corner: gofpdf cannot read it
	// as it is.
	deep := image.NewNRGBA64(image.Rect(0, 0, 40, 20))
	for x := range 40 {
		for y := range 20 {
			deep.SetNRGBA64(x, y, color.NRGBA64{R: 0xffff, G: 0x8000, A: 0xffff})
		}
	}
	deep.SetNRGBA64(0, 0, color.NRGBA64{})
	if checkLogoPrintable(encode(deep, false)) == nil {
		t.Fatal("expected gofpdf to refuse a 16-bit PNG; the test no longer shows what normalizeLogo is for")
	}
	data, width, height, err := normalizeLogo(encode(deep, false))
	if err != nil {
		t.Fatalf("16-bit PNG: %v", err)
	}
	if width != 40 || height != 20 {
		t.Errorf("want 40 × 20 pixels, got %d × %d", width, height)
	}
	if err := checkLogoPrintable(data); err != nil {
		t.Errorf("the normalized logo should print: %v", err)
	}
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	if _, _, _, a := img.At(0, 0).RGBA(); a != 0 {
		t.Errorf("the transparent corner should stay transparent, got alpha %d", a)
	}

	photo := image.NewRGBA(image.Rect(0, 0, 30, 30))
	if _, _, _, err := normalizeLogo(encode(photo, true)); err != nil {
		t.Errorf("JPEG: %v", err)
	}

	if _, _, _, err := normalizeLogo([]byte("RIFF\x00\x00\x00\x00WEBPVP8 ")); !errors.Is(err, errLogoFormat) {
		t.Errorf("WebP: want errLogoFormat, got %v", err)
	}
	if _, _, _, err := normalizeLogo([]byte("<svg/>")); !errors.Is(err, errLogoFormat) {
		t.Errorf("SVG: want errLogoFormat, got %v", err)
	}
	huge := image.NewGray(image.Rect(0, 0, maxLogoSide+1, 1))
	if _, _, _, err := normalizeLogo(encode(huge, false)); !errors.Is(err, errLogoSize) {
		t.Errorf("too wide: want errLogoSize, got %v", err)
	}
}
