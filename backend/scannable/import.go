package scannable

import (
	"context"
	"database/sql"
	"fmt"
	"math"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/RackLog/racklog/backend/catalog"
	"github.com/RackLog/racklog/backend/productcode"
)

// Options control an import.
type Options struct {
	OrganizationID int
	// DryRun does the whole import and then rolls it back, so the result
	// tells what an import would do.
	DryRun bool
	// CheckIntervalDays is the inspection interval of new material types that
	// are not linked to a catalog entry with an interval of its own. 0 for none.
	CheckIntervalDays int
	// Now is the time recorded for gear without a date of its own; the zero
	// value means time.Now.
	Now time.Time
}

// Note is something the import has to tell about one item.
type Note struct {
	// Line is the line of the file the item starts on.
	Line int `json:"line"`
	// Item names the item: its alternative ID or product, and its serial number.
	Item string `json:"item"`
	// Skipped is true for an item that was not imported.
	Skipped bool   `json:"skipped,omitempty"`
	Text    string `json:"text"`
}

// Result tells what an import did, or would do in a dry run.
type Result struct {
	DryRun bool `json:"dry_run"`
	// Items counts the items in the file, Materials the ones imported.
	Items     int `json:"items"`
	Materials int `json:"materials"`
	Skipped   int `json:"skipped"`
	WithTag   int `json:"with_tag"`
	// WithSerial counts the imported gear with a serial number.
	WithSerial int `json:"with_serial"`
	// Checks counts the inspections recorded; Discarded those that
	// discarded the gear. WithoutCheck counts gear imported without one.
	Checks       int `json:"checks"`
	Discarded    int `json:"discarded"`
	WithoutCheck int `json:"without_check"`
	// TypesCreated includes TypesFromCatalog, the new types linked to the catalog.
	TypesCreated       int      `json:"types_created"`
	TypesFromCatalog   int      `json:"types_from_catalog"`
	TypesReused        int      `json:"types_reused"`
	CollectionsCreated []string `json:"collections_created"`
	CollectionsReused  []string `json:"collections_reused"`
	Notes              []Note   `json:"notes"`
}

// noon is the time of day given to dates without one, so they show as the
// same day in every time zone near Europe.
const noon = 12 * time.Hour

// Run imports the rows into an organization in one transaction: either all
// of them arrive or nothing. Items imported before, recognized by their
// Scannable link in the note of the gear, are skipped. A serial number that
// is a manufacturer's code is replaced in rows by the one in the code.
func Run(ctx context.Context, db *sql.DB, rows []Row, opts Options) (*Result, error) {
	if len(rows) == 0 {
		return nil, fmt.Errorf("%w: die Datei enthält keine Einträge", ErrNotAnExport)
	}
	now := opts.Now
	if now.IsZero() {
		now = time.Now()
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	im := &importer{
		ctx: ctx, tx: tx, opts: opts, now: now.UTC(),
		result: &Result{
			DryRun: opts.DryRun, Items: len(rows),
			CollectionsCreated: []string{}, CollectionsReused: []string{}, Notes: []Note{},
		},
		types:       map[string]int{},
		collections: map[string]int{},
		catalog:     indexCatalog(),
	}
	for i := range rows {
		if err := im.row(&rows[i]); err != nil {
			return nil, fmt.Errorf("Zeile %d: %w", rows[i].Line, err)
		}
	}

	if opts.DryRun {
		return im.result, nil
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return im.result, nil
}

type importer struct {
	ctx    context.Context
	tx     *sql.Tx
	opts   Options
	now    time.Time
	result *Result
	// types and collections map names in lower case to IDs.
	types       map[string]int
	collections map[string]int
	catalog     map[string][]catalog.Entry
}

func (im *importer) note(r *Row, skipped bool, format string, args ...any) {
	im.result.Notes = append(im.result.Notes, Note{
		Line: r.Line, Item: label(r), Skipped: skipped, Text: fmt.Sprintf(format, args...),
	})
}

func (im *importer) row(r *Row) error {
	// Scannable keeps some manufacturer's codes whole as the serial number;
	// the gear gets the serial number in them, which a scan of the code finds.
	code, _ := productcode.Parse(r.SerialNumber)
	if code.Serial != "" {
		r.SerialNumber = code.Serial
	}

	link := scannableLink(r)
	if link != "" {
		var known bool
		err := im.tx.QueryRowContext(im.ctx,
			`SELECT EXISTS(SELECT 1 FROM material WHERE organization_id = $1 AND strpos(COALESCE(info, ''), $2) > 0)`,
			im.opts.OrganizationID, link).Scan(&known)
		if err != nil {
			return err
		}
		if known {
			im.result.Skipped++
			im.note(r, true, "Schon importiert.")
			return nil
		}
	}

	typeID, err := im.materialType(r)
	if err != nil {
		return err
	}
	collectionID, err := im.collection(r)
	if err != nil {
		return err
	}

	var info []string
	if r.BatchNumber != "" {
		info = append(info, "Charge "+r.BatchNumber)
	}
	// The day of first use goes into its own field; a month, or a date that
	// cannot be read, stays in the note.
	var firstUse any
	if r.FirstUse != "" {
		if day, err := time.Parse("2006-01-02", strings.TrimSpace(r.FirstUse)); err == nil && day.Year() >= 1900 {
			firstUse = day.Format("2006-01-02")
		} else {
			info = append(info, "Erster Einsatz "+germanDate(r.FirstUse))
		}
	}
	if r.Expiry != "" {
		info = append(info, "Ablauf "+germanDate(r.Expiry))
	}
	if status := strings.ToLower(r.Status); status != "" && status != "safe" {
		info = append(info, "Scannable-Status: "+statusText(r.Status))
	}

	tag, err := im.tag(r)
	if err != nil {
		return err
	}
	if tag == "" && r.NFCAliases != "" {
		info = append(info, "NFC "+r.NFCAliases)
	}

	serial := r.SerialNumber
	if utf8.RuneCountInString(serial) > 100 {
		info = append(info, "SN "+printable(serial))
		im.note(r, false, "Seriennummer ist länger als 100 Zeichen: steht in der Notiz.")
		serial = ""
	}
	if serial != "" {
		var others int
		err := im.tx.QueryRowContext(im.ctx,
			`SELECT COUNT(*) FROM material WHERE organization_id = $1 AND serial_number <> '' AND LOWER(serial_number) = LOWER($2)`,
			im.opts.OrganizationID, serial).Scan(&others)
		if err != nil {
			return err
		}
		if others > 0 {
			im.note(r, false, "Seriennummer hat schon ein anderes Teil: ein Scan findet keins von beiden über die Seriennummer.")
		}
	}

	production := ""
	if r.Manufactured != "" {
		if day, ok := parseDay(r.Manufactured); ok {
			production = day.Format("2006-01")
		} else {
			im.note(r, false, "Herstellungsdatum „%s“ nicht lesbar, nicht übernommen.", r.Manufactured)
		}
	} else {
		production = code.Produced
	}

	createdAt := im.now
	if day, ok := parseDay(r.Added); ok {
		createdAt = day.Add(noon)
	}

	result := strings.ToLower(r.Result)
	status := strings.ToLower(r.Status)
	discard := result == "failed" || status == "failed" || status == "unsafe" || status == "retired"

	var materialID int
	err = im.tx.QueryRowContext(im.ctx, `
		INSERT INTO material (tag_id, serial_number, alt_name, material_type_id, created_at, active, info,
			production_date, organization_id, collection_id, first_use_date)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
		nullString(tag), serial, cut(r.AlternativeID, 100), typeID, createdAt, !discard,
		joinInfo(info, link), production, im.opts.OrganizationID, nullID(collectionID), firstUse,
	).Scan(&materialID)
	if err != nil {
		return err
	}
	im.result.Materials++
	if tag != "" {
		im.result.WithTag++
	}
	if serial != "" {
		im.result.WithSerial++
	}

	checkNote := "Aus Scannable übernommen"
	if r.InspectedBy != "" {
		checkNote += ", geprüft von " + r.InspectedBy
	}
	if result == "monitoring" || status == "monitoring" {
		checkNote += ". Scannable: unter Beobachtung (Monitoring)"
	}
	if r.Notes != "" {
		checkNote += ". " + r.Notes
	}

	day, dated := parseDay(r.InspectionDate)
	switch {
	case discard:
		date := createdAt
		if dated {
			date = day.Add(noon)
		}
		if err := im.check(materialID, date, "Discarded", checkNote); err != nil {
			return err
		}
		im.result.Discarded++
		im.note(r, false, "In Scannable nicht bestanden: als ausgesondert übernommen.")
	case (result == "passed" || result == "monitoring") && dated:
		if err := im.check(materialID, day.Add(noon), "Passed", checkNote); err != nil {
			return err
		}
		if result == "monitoring" || status == "monitoring" {
			im.note(r, false, "In Scannable unter Beobachtung (Monitoring): als bestanden übernommen, mit Hinweis in der Prüfung.")
		}
	default:
		im.result.WithoutCheck++
		im.note(r, false, "Ohne Prüfergebnis in Scannable: ohne Prüfung übernommen, bitte prüfen.")
	}

	switch status {
	case "expired":
		if r.Expiry != "" {
			im.note(r, false, "In Scannable abgelaufen (Ablauf %s): bitte entscheiden, ob es ausgesondert wird.", germanDate(r.Expiry))
		} else {
			im.note(r, false, "In Scannable abgelaufen: bitte entscheiden, ob es ausgesondert wird.")
		}
	case "safety notice":
		im.note(r, false, "In Scannable mit Sicherheitshinweis des Herstellers markiert: bitte prüfen.")
	}
	return nil
}

func (im *importer) check(materialID int, date time.Time, result, note string) error {
	_, err := im.tx.ExecContext(im.ctx,
		`INSERT INTO checks (date, result, id_material, organization_id, note) VALUES ($1, $2, $3, $4, $5)`,
		date, result, materialID, im.opts.OrganizationID, cut(note, 1000))
	if err == nil {
		im.result.Checks++
	}
	return err
}

// tag returns the first NFC alias as a tag ID, or "" when there is none or
// it cannot be used.
func (im *importer) tag(r *Row) (string, error) {
	alias, _, _ := strings.Cut(r.NFCAliases, ",")
	tag := strings.ToUpper(strings.Map(func(c rune) rune {
		if c == ':' || unicode.IsSpace(c) {
			return -1
		}
		return c
	}, alias))
	if tag == "" {
		return "", nil
	}
	if len(tag) < 5 || len(tag) > 100 {
		im.note(r, false, "NFC-Alias „%s“ taugt nicht als Tag-ID: steht in der Notiz.", alias)
		return "", nil
	}
	var taken bool
	err := im.tx.QueryRowContext(im.ctx,
		`SELECT EXISTS(SELECT 1 FROM material WHERE organization_id = $1 AND LOWER(tag_id) = LOWER($2))`,
		im.opts.OrganizationID, tag).Scan(&taken)
	if err != nil {
		return "", err
	}
	if taken {
		im.note(r, false, "Tag-ID %s hat schon ein anderes Teil: ohne Tag übernommen, steht in der Notiz.", tag)
		return "", nil
	}
	return tag, nil
}

// materialType finds the type of an item by its name, or creates it.
func (im *importer) materialType(r *Row) (int, error) {
	name := typeName(r)
	key := strings.ToLower(name)
	if id, ok := im.types[key]; ok {
		return id, nil
	}

	var id int
	err := im.tx.QueryRowContext(im.ctx,
		`SELECT id FROM material_type WHERE organization_id = $1 AND LOWER(name) = LOWER($2) ORDER BY id LIMIT 1`,
		im.opts.OrganizationID, name).Scan(&id)
	if err == nil {
		im.types[key] = id
		im.result.TypesReused++
		return id, nil
	}
	if err != sql.ErrNoRows {
		return 0, err
	}

	t := newType{
		manufacturer: r.Manufacturer,
		model:        firstOf(r.Variant, r.Product),
		partNumber:   r.PartNumber,
		category:     category(r.Category),
		standards:    r.Certification,
	}
	if im.opts.CheckIntervalDays > 0 {
		t.interval = &im.opts.CheckIntervalDays
	}
	entry, linked := im.catalogEntry(r)
	if linked {
		t.fromCatalog(entry)
		im.result.TypesFromCatalog++
	}

	err = im.tx.QueryRowContext(im.ctx, `
		INSERT INTO material_type (organization_id, name, check_interval_days,
			manufacturer, model, part_number, category, standards, material,
			lifespan_years, weight_g, strength_kn, max_load_kg, manual_url, product_url, catalog_key)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
		RETURNING id`,
		im.opts.OrganizationID, name, t.interval,
		cut(t.manufacturer, 100), cut(t.model, 100), cut(t.partNumber, 100), t.category, cut(t.standards, 300), t.material,
		t.lifespan, t.weight, t.strength, t.maxLoad, t.manualURL, t.productURL, t.catalogKey,
	).Scan(&id)
	if err != nil {
		return 0, err
	}
	im.types[key] = id
	im.result.TypesCreated++
	return id, nil
}

type newType struct {
	interval                                  *int
	manufacturer, model, partNumber, category string
	standards, material                       string
	lifespan                                  *int
	weight, strength, maxLoad                 *float64
	manualURL, productURL, catalogKey         string
}

// fromCatalog takes the data of a catalog entry, as picking it in the app does.
func (t *newType) fromCatalog(e catalog.Entry) {
	t.manufacturer, t.model, t.partNumber = e.Manufacturer, e.Model, e.PartNumber
	t.category, t.material = e.Category, e.Material
	if len(e.Standards) > 0 {
		t.standards = strings.Join(e.Standards, ", ")
	}
	if e.CheckIntervalMonths != nil {
		days := int(math.Round(float64(*e.CheckIntervalMonths) * 365 / 12))
		t.interval = &days
	}
	t.lifespan = e.LifespanYears
	t.weight, t.strength, t.maxLoad = e.WeightG, e.StrengthKN, e.MaxLoadKG
	t.manualURL, t.productURL, t.catalogKey = e.ManualURL, e.ProductURL, e.Key
}

// catalogEntry is the one catalog entry with the item's part number and
// manufacturer. A product name alone is not enough: one name often covers
// several variants, and a wrong link would give the gear a wrong lifespan.
func (im *importer) catalogEntry(r *Row) (catalog.Entry, bool) {
	maker := compact(r.Manufacturer)
	if maker == "" {
		return catalog.Entry{}, false
	}
	var match []catalog.Entry
	for _, e := range im.catalog[compact(r.PartNumber)] {
		if other := compact(e.Manufacturer); strings.HasPrefix(maker, other) || strings.HasPrefix(other, maker) {
			match = append(match, e)
		}
	}
	if len(match) != 1 {
		return catalog.Entry{}, false
	}
	return match[0], true
}

func indexCatalog() map[string][]catalog.Entry {
	index := map[string][]catalog.Entry{}
	for _, e := range catalog.All() {
		if key := compact(e.PartNumber); key != "" {
			index[key] = append(index[key], e)
		}
	}
	return index
}

// collection finds the collection of an item's first label, or creates it.
// 0 for an item without labels.
func (im *importer) collection(r *Row) (int, error) {
	var labels []string
	for _, label := range strings.Split(r.Labels, ",") {
		if label = strings.TrimSpace(label); label != "" {
			labels = append(labels, label)
		}
	}
	if len(labels) == 0 {
		return 0, nil
	}
	name := cut(labels[0], 100)
	if len(labels) > 1 {
		im.note(r, false, "Mehrere Labels (%s): in die Sammlung „%s“ übernommen.", strings.Join(labels, ", "), name)
	}
	key := strings.ToLower(name)
	if id, ok := im.collections[key]; ok {
		return id, nil
	}

	var id int
	var stored string
	err := im.tx.QueryRowContext(im.ctx,
		`SELECT id, name FROM collections WHERE organization_id = $1 AND LOWER(name) = LOWER($2) ORDER BY id LIMIT 1`,
		im.opts.OrganizationID, name).Scan(&id, &stored)
	switch {
	case err == nil:
		im.result.CollectionsReused = append(im.result.CollectionsReused, stored)
	case err == sql.ErrNoRows:
		err = im.tx.QueryRowContext(im.ctx, `
			INSERT INTO collections (organization_id, name, position)
			VALUES ($1, $2, (SELECT COALESCE(MAX(position), -1) + 1 FROM collections WHERE organization_id = $1))
			RETURNING id`, im.opts.OrganizationID, name).Scan(&id)
		if err != nil {
			return 0, err
		}
		im.result.CollectionsCreated = append(im.result.CollectionsCreated, name)
	default:
		return 0, err
	}
	im.collections[key] = id
	return id, nil
}

// typeName is the name of an item's material type: Scannable's item name,
// which holds product, variant and part number.
func typeName(r *Row) string {
	name := r.Item
	if name == "" {
		name = strings.TrimSpace(r.Manufacturer + " " + firstOf(r.Variant, r.Product))
	}
	if utf8.RuneCountInString(name) < 2 {
		name = strings.TrimSpace(name + " (Scannable)")
	}
	return cut(name, 100)
}

// category maps a Scannable product category to one of catalog.Categories.
func category(scannable string) string {
	c := strings.ToLower(scannable)
	has := func(words ...string) bool {
		for _, w := range words {
			if strings.Contains(c, w) {
				return true
			}
		}
		return false
	}
	switch {
	case c == "":
		return ""
	case has("carabiner", "connector", "quicklink", "maillon", "shackle") || c == "rings":
		return "connector"
	case has("ascender", "rope clamp"):
		return "ascender"
	case strings.HasPrefix(c, "rope"):
		return "rope"
	case has("sling"):
		return "sling"
	case has("descender"):
		return "descender"
	case has("pulley"):
		return "pulley"
	case has("anchor"):
		return "anchor"
	case has("harness"):
		return "harness"
	case has("helmet"):
		return "helmet"
	case has("lanyard", "energy absorber"):
		return "lanyard"
	case has("fall arrest", "retract"):
		return "fall_arrester"
	case has("belay"):
		return "belay_device"
	case has("via ferrata"):
		return "via_ferrata"
	case has("rescue", "stretcher"):
		return "rescue"
	default:
		return "other"
	}
}

// scannableLink is the address of the item in Scannable. It marks the gear
// as imported, in its note.
func scannableLink(r *Row) string {
	if r.ID != "" {
		return "https://app.scannable.io/" + r.ID
	}
	return r.Link
}

func joinInfo(parts []string, link string) string {
	text := strings.Join(parts, " · ")
	if link == "" {
		return cut(text, 500)
	}
	room := 500 - utf8.RuneCountInString(link) - len(" · Scannable ")
	text = cut(text, room)
	if text != "" {
		text += " · "
	}
	return text + "Scannable " + link
}

func statusText(status string) string {
	switch strings.ToLower(status) {
	case "expired":
		return "abgelaufen"
	case "safety notice":
		return "Sicherheitshinweis"
	case "monitoring":
		return "unter Beobachtung"
	case "failed":
		return "nicht bestanden"
	}
	return status
}

// label names an item in notes.
func label(r *Row) string {
	name := firstOf(r.AlternativeID, r.Item, r.Variant, r.Product)
	if serial := printable(r.SerialNumber); serial != "" {
		if name == "" {
			return "SN " + serial
		}
		return name + " · SN " + serial
	}
	return name
}

func parseDay(text string) (time.Time, bool) {
	for _, layout := range []string{"2006-01-02", "2006-01"} {
		if day, err := time.Parse(layout, strings.TrimSpace(text)); err == nil {
			return day, true
		}
	}
	return time.Time{}, false
}

func germanDate(text string) string {
	if day, err := time.Parse("2006-01-02", text); err == nil {
		return day.Format("02.01.2006")
	}
	return text
}

// compact is the text in lower case with letters and digits only.
func compact(text string) string {
	return strings.Map(func(c rune) rune {
		if unicode.IsLetter(c) || unicode.IsDigit(c) {
			return unicode.ToLower(c)
		}
		return -1
	}, text)
}

// printable replaces control characters, e.g. the group separators of raw
// GS1 codes, with spaces.
func printable(text string) string {
	return strings.Join(strings.FieldsFunc(text, unicode.IsControl), " ")
}

func firstOf(texts ...string) string {
	for _, t := range texts {
		if t = strings.TrimSpace(t); t != "" {
			return t
		}
	}
	return ""
}

// cut shortens text to at most max characters.
func cut(text string, max int) string {
	if max <= 0 {
		return ""
	}
	if utf8.RuneCountInString(text) <= max {
		return text
	}
	runes := []rune(text)
	return strings.TrimSpace(string(runes[:max-1])) + "…"
}

func nullString(text string) sql.NullString {
	return sql.NullString{String: text, Valid: text != ""}
}

func nullID(id int) sql.NullInt64 {
	return sql.NullInt64{Int64: int64(id), Valid: id > 0}
}
