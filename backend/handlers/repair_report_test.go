package handlers

import (
	"slices"
	"strings"
	"testing"
	"time"
)

func TestRepairReportRows(t *testing.T) {
	inCollection := 7
	repairs := []repairCount{
		{MaterialTypeID: 1, MaterialType: "Abseilgerät", TagID: "TAG-0001", AltName: "Gerät 1", Count: 4,
			LastDate: time.Date(2024, 3, 9, 22, 0, 0, 0, time.UTC),
			Parts:    []partCount{{"Seil", 3}, {"Bremsnocke", 1}}, CollectionID: &inCollection},
		{MaterialTypeID: 2, MaterialType: "Gurt", TagID: "TAG-0002", Count: 1,
			LastDate: time.Date(2024, 3, 1, 8, 0, 0, 0, time.UTC), Parts: []partCount{}},
	}

	rows, notes := repairReportRows(repairs, reportOptions{})
	want := [][]string{
		{"TAG-0001", "Gerät 1", "Abseilgerät", "4", "09.03.2024"},
		{"TAG-0002", "", "Gurt", "1", "01.03.2024"},
	}
	if !slices.EqualFunc(rows, want, slices.Equal[[]string]) {
		t.Errorf("rows: want %v, got %v", want, rows)
	}
	if !slices.Equal(notes, []string{"Seil 3-mal, Bremsnocke 1-mal", ""}) {
		t.Errorf("notes: got %q", notes)
	}

	if rows, _ := repairReportRows(repairs, reportOptions{types: map[int]bool{2: true}}); len(rows) != 1 || rows[0][0] != "TAG-0002" {
		t.Errorf("type filter: got %v", rows)
	}
	if rows, _ := repairReportRows(repairs, reportOptions{collections: map[int]bool{7: true}}); len(rows) != 1 || rows[0][0] != "TAG-0001" {
		t.Errorf("collection filter: got %v", rows)
	}
	if rows, _ := repairReportRows(repairs, reportOptions{types: map[int]bool{3: true}}); rows != nil {
		t.Errorf("no repairs of the type: got %v", rows)
	}
}

func TestWithPartsByName(t *testing.T) {
	known := []checkPart{{id: 10, name: "Seil", position: 0}, {id: 12, name: "Feder", position: 2}}
	names := func(parts []checkPart) string {
		s := []string{}
		for _, p := range parts {
			s = append(s, p.name+"@"+string(rune('0'+p.position)))
		}
		return strings.Join(s, " ")
	}

	cases := []struct {
		what  string
		known []checkPart
		ids   []int
		names []string
		ok    bool
		want  string
	}{
		{"all known", known, []int{12, 10}, nil, true, "Seil@0 Feder@2"},
		{"missing without names", known, []int{10, 12, 99}, nil, false, ""},
		{"missing by name", known, []int{99, 10, 98, 12}, []string{" Öse ", "x", "Nocke", "y"}, true, "Seil@0 Feder@2 Öse@3 Nocke@4"},
		{"name of a known part", known[:1], []int{10, 99}, []string{"Seil", "seil"}, true, "Seil@0"},
		{"name twice", nil, []int{98, 99}, []string{"Öse", "Öse"}, true, "Öse@0"},
		{"empty name", known[:1], []int{10, 99}, []string{"Seil", " "}, false, ""},
		{"too long name", nil, []int{99}, []string{strings.Repeat("ß", 101)}, false, ""},
		{"longest name", nil, []int{99}, []string{strings.Repeat("ß", 100)}, true, strings.Repeat("ß", 100) + "@0"},
	}
	for _, c := range cases {
		parts, ok := withPartsByName(c.known, c.ids, c.names)
		if ok != c.ok || (ok && names(parts) != c.want) {
			t.Errorf("%s: want %v %q, got %v %q", c.what, c.ok, c.want, ok, names(parts))
		}
		for _, p := range parts {
			if (p.id == 0) != (p.partID() == nil) {
				t.Errorf("%s: part %+v has part ID %v", c.what, p, p.partID())
			}
		}
	}

	ids, partNames := uniquePartRefs([]int{3, 1, 3, 2}, []string{"a", "b", "c", "d"})
	if !slices.Equal(ids, []int{3, 1, 2}) || !slices.Equal(partNames, []string{"a", "b", "d"}) {
		t.Errorf("uniquePartRefs: got %v %v", ids, partNames)
	}
	if _, partNames := uniquePartRefs([]int{3, 3}, nil); partNames != nil {
		t.Errorf("uniquePartRefs without names: got %v", partNames)
	}
}
