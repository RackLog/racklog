// Package catalog holds the public product catalog: gear of well-known
// manufacturers with the data from their manuals. It is compiled into the
// binary from the JSON files in data/, one file per manufacturer.
//
// Organizations do not use catalog entries directly. They copy one into a
// material type of their own, which they may then adjust.
package catalog

import (
	"embed"
	"encoding/json"
	"fmt"
	"path"
	"sort"
	"strings"
)

//go:embed data/*.json
var files embed.FS

// Categories are the kinds of gear a catalog entry or material type can be.
var Categories = []string{
	"harness", "helmet", "lanyard", "fall_arrester", "rope", "sling",
	"connector", "descender", "ascender", "belay_device", "auto_belay",
	"pulley", "anchor", "rescue", "via_ferrata", "other",
}

// Entry is one product model as described by its manufacturer.
type Entry struct {
	// Key identifies the entry and stays the same across releases.
	Key          string   `json:"key"`
	Manufacturer string   `json:"manufacturer"`
	Model        string   `json:"model"`
	PartNumber   string   `json:"part_number"`
	Category     string   `json:"category"`
	Standards    []string `json:"standards"`
	// Material is textile, metal or mixed.
	Material string `json:"material"`
	// LifespanYears counts from the date of manufacture. Nil when the
	// manufacturer states none or the lifetime is unlimited.
	LifespanYears       *int     `json:"lifespan_years"`
	LifespanUnlimited   bool     `json:"lifespan_unlimited"`
	CheckIntervalMonths *int     `json:"check_interval_months"`
	WeightG             *float64 `json:"weight_g"`
	// StrengthKN is the minimum breaking strength.
	StrengthKN *float64 `json:"strength_kn"`
	// MaxLoadKG is the highest rated user weight or working load.
	MaxLoadKG  *float64 `json:"max_load_kg"`
	ManualURL  string   `json:"manual_url"`
	ProductURL string   `json:"product_url"`
}

var (
	entries []Entry
	byKey   = map[string]*Entry{}
)

func init() {
	if err := load(); err != nil {
		panic("catalog: " + err.Error())
	}
}

func load() error {
	names, err := files.ReadDir("data")
	if err != nil {
		return err
	}
	known := map[string]bool{}
	for _, c := range Categories {
		known[c] = true
	}

	for _, name := range names {
		raw, err := files.ReadFile(path.Join("data", name.Name()))
		if err != nil {
			return err
		}
		var list []Entry
		if err := json.Unmarshal(raw, &list); err != nil {
			return fmt.Errorf("%s: %w", name.Name(), err)
		}
		for _, e := range list {
			if e.Key == "" || e.Manufacturer == "" || e.Model == "" {
				return fmt.Errorf("%s: entry %q lacks key, manufacturer or model", name.Name(), e.Key)
			}
			if !known[e.Category] {
				return fmt.Errorf("%s: entry %q has unknown category %q", name.Name(), e.Key, e.Category)
			}
			if e.Standards == nil {
				e.Standards = []string{}
			}
			entries = append(entries, e)
		}
	}

	sort.SliceStable(entries, func(i, j int) bool {
		a, b := entries[i], entries[j]
		if a.Manufacturer != b.Manufacturer {
			return strings.ToLower(a.Manufacturer) < strings.ToLower(b.Manufacturer)
		}
		return strings.ToLower(a.Model) < strings.ToLower(b.Model)
	})
	for i := range entries {
		if byKey[entries[i].Key] != nil {
			return fmt.Errorf("duplicate key %q", entries[i].Key)
		}
		byKey[entries[i].Key] = &entries[i]
	}
	return nil
}

// All returns every entry, sorted by manufacturer and model. Do not modify it.
func All() []Entry { return entries }

// Get returns the entry with the given key.
func Get(key string) (Entry, bool) {
	e, ok := byKey[key]
	if !ok {
		return Entry{}, false
	}
	return *e, true
}
