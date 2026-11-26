package handlers

import (
	"slices"
	"testing"
)

func TestSearchWords(t *testing.T) {
	tests := []struct {
		text string
		want []string
	}{
		{"", []string{}},
		{"  Seil 12 ", []string{"Seil", "12"}},
		{"AB-12_3", []string{"AB123"}},
		{"04:A2:3B", []string{"04A23B"}},
		{"seil - 12", []string{"seil", "12"}},
		{"-- :", []string{}},
		{"1 2 3 4 5 6 7 8 9 10", []string{"1", "2", "3", "4", "5", "6", "7", "8"}},
	}
	for _, tt := range tests {
		if got := searchWords(tt.text); !slices.Equal(got, tt.want) {
			t.Errorf("searchWords(%q) = %q, want %q", tt.text, got, tt.want)
		}
	}
}
