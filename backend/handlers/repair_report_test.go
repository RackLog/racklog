package handlers

import (
	"maps"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/RackLog/racklog/backend/models"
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
		parts, ok := withPartsByName(c.known, c.ids, c.names, nil)
		if ok != c.ok || (ok && names(parts) != c.want) {
			t.Errorf("%s: want %v %q, got %v %q", c.what, c.ok, c.want, ok, names(parts))
		}
		for _, p := range parts {
			if (p.id == 0) != (p.partID() == nil) {
				t.Errorf("%s: part %+v has part ID %v", c.what, p, p.partID())
			}
		}
	}

	// Production months follow the IDs through the reordering, and parts kept
	// by name get theirs too.
	dates := map[int]string{12: "2025-03", 99: "2024-11"}
	parts, ok := withPartsByName(known, []int{12, 10, 99}, []string{"Feder", "Seil", "Öse"}, dates)
	got := []string{}
	for _, p := range parts {
		got = append(got, p.name+"="+p.productionDate)
	}
	if !ok || !slices.Equal(got, []string{"Seil=", "Feder=2025-03", "Öse=2024-11"}) {
		t.Errorf("production months: got %v %v", ok, got)
	}

	ids, partNames := uniquePartRefs([]int{3, 1, 3, 2}, []string{"a", "b", "c", "d"})
	if !slices.Equal(ids, []int{3, 1, 2}) || !slices.Equal(partNames, []string{"a", "b", "d"}) {
		t.Errorf("uniquePartRefs: got %v %v", ids, partNames)
	}
	if _, partNames := uniquePartRefs([]int{3, 3}, nil); partNames != nil {
		t.Errorf("uniquePartRefs without names: got %v", partNames)
	}
}

func TestProductionDatesOfParts(t *testing.T) {
	cases := []struct {
		what  string
		ids   []int
		dates []string
		ok    bool
		want  map[int]string
	}{
		{"none", []int{1, 2}, nil, true, map[int]string{}},
		{"index by index", []int{1, 2, 3}, []string{"2025-03", "", " 2019-12 "}, true, map[int]string{1: "2025-03", 3: "2019-12"}},
		{"twice, first month wins", []int{1, 1, 1}, []string{"", "2025-03", "2024-01"}, true, map[int]string{1: "2025-03"}},
		{"fewer months than parts", []int{1, 2}, []string{"2025-03"}, false, nil},
		{"month 13", []int{1}, []string{"2025-13"}, false, nil},
		{"one digit month", []int{1}, []string{"2025-3"}, false, nil},
		{"a day", []int{1}, []string{"2025-03-01"}, false, nil},
		{"before 1900", []int{1}, []string{"1899-12"}, false, nil},
	}
	for _, c := range cases {
		got, ok := productionDatesOfParts(c.ids, c.dates)
		if ok != c.ok || (ok && !maps.Equal(got, c.want)) {
			t.Errorf("%s: want %v %v, got %v %v", c.what, c.ok, c.want, ok, got)
		}
	}
}

func TestReplacedText(t *testing.T) {
	id := 4
	parts := []models.ReplacedPart{
		{PartID: &id, Name: "Nocke", ProductionDate: "2025-03"},
		{Name: "Feder"},
	}
	if got := replacedText(parts); got != "Nocke (Herst. 03/2025), Feder" {
		t.Errorf("got %q", got)
	}
	if got := partNames(parts); !slices.Equal(got, []string{"Nocke", "Feder"}) {
		t.Errorf("names: got %q", got)
	}
	if partNames(nil) != nil {
		t.Error("names of no parts should be nil")
	}
}
