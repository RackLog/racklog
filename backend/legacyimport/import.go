package legacyimport

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strings"
)

// Options control an import.
type Options struct {
	// OwnerEmail names an existing user who becomes owner of the imported
	// organizations. It may be empty only while the database has no users:
	// the first user then becomes owner of everything on the next start.
	OwnerEmail string
	// DryRun does the whole import and then rolls it back.
	DryRun bool
	// AllowDuplicateNames imports a mandate even if an organization with its
	// name exists already. Without it such an import is refused, which keeps
	// a dump from being imported twice by accident.
	AllowDuplicateNames bool
}

// Organization counts what was imported into one organization.
type Organization struct {
	ID          int
	Name        string
	Types       int
	Materials   int
	Checks      int
	Groups      int
	GroupMember int
}

// Result describes a finished import.
type Result struct {
	Organizations []*Organization
	// Warnings name data that was changed or left out on the way.
	Warnings []string
}

// Run imports a dump in one transaction: either all of it arrives or nothing.
// The database must already have the RackLog schema.
func Run(ctx context.Context, db *sql.DB, dump Dump, opts Options) (*Result, error) {
	if dump["mandates"] == nil || dump["material"] == nil {
		return nil, errors.New("this is not an RFIDmanager dump: it has no mandates or no material table")
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	im := &importer{ctx: ctx, tx: tx, dump: dump, result: &Result{},
		orgs: map[string]*Organization{}, types: map[string]mapped{}, materials: map[string]mapped{}, groups: map[string]mapped{}}

	steps := []func(Options) error{
		im.organizations, im.materialTypes, im.gear, im.checks, im.materialGroups,
	}
	for _, step := range steps {
		if err := step(opts); err != nil {
			return nil, err
		}
	}
	if n := len(dump.rows("material_links")); n > 0 {
		im.warn("%d rows in material_links were not imported: start RFIDmanager once more so it turns them into groups, then dump again", n)
	}

	if opts.DryRun {
		return im.result, nil
	}
	return im.result, tx.Commit()
}

// mapped is a row that was imported: its new ID and its organization.
type mapped struct {
	id  int
	org *Organization
}

type importer struct {
	ctx    context.Context
	tx     *sql.Tx
	dump   Dump
	result *Result

	// Old IDs, as they are written in the dump, to what they became.
	orgs       map[string]*Organization
	defaultOrg *Organization // for rows without a mandate
	types      map[string]mapped
	materials  map[string]mapped
	groups     map[string]mapped
}

func (im *importer) warn(format string, args ...any) {
	im.result.Warnings = append(im.result.Warnings, fmt.Sprintf(format, args...))
}

// orgOf finds the organization a row belongs to. Rows from before RFIDmanager
// had mandates carry none and go to the default mandate.
func (im *importer) orgOf(table string, row Row) (*Organization, error) {
	id, _ := row.Get("id")
	mandate, ok := row.Get("mandate_id")
	if !ok {
		if im.defaultOrg == nil {
			return nil, fmt.Errorf("%s %s has no mandate and the dump has no default mandate", table, id)
		}
		return im.defaultOrg, nil
	}
	org := im.orgs[mandate]
	if org == nil {
		return nil, fmt.Errorf("%s %s belongs to mandate %s, which is not in the dump", table, id, mandate)
	}
	return org, nil
}

func (im *importer) organizations(opts Options) error {
	var users int
	if err := im.tx.QueryRowContext(im.ctx, `SELECT COUNT(*) FROM users`).Scan(&users); err != nil {
		return err
	}
	ownerID := 0
	email := strings.ToLower(strings.TrimSpace(opts.OwnerEmail))
	switch {
	case email != "":
		err := im.tx.QueryRowContext(im.ctx, `SELECT id FROM users WHERE email = $1`, email).Scan(&ownerID)
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("there is no user with the email address %s", email)
		} else if err != nil {
			return err
		}
	case users > 0:
		return errors.New("name the user who becomes owner of the imported organizations with -owner")
	}

	for _, row := range im.dump.rows("mandates") {
		id, _ := row.Get("id")
		name, _ := row.Get("name")

		if !opts.AllowDuplicateNames {
			var exists bool
			if err := im.tx.QueryRowContext(im.ctx, `SELECT EXISTS (SELECT 1 FROM organizations WHERE name = $1)`, name).Scan(&exists); err != nil {
				return err
			}
			if exists {
				return fmt.Errorf("an organization named %q exists already. Was this dump imported before? Use -allow-duplicate-names to import it anyway", name)
			}
		}

		org := &Organization{Name: name}
		if err := im.tx.QueryRowContext(im.ctx, `INSERT INTO organizations (name) VALUES ($1) RETURNING id`, name).Scan(&org.ID); err != nil {
			return fmt.Errorf("organization %q: %w", name, err)
		}
		if ownerID != 0 {
			if _, err := im.tx.ExecContext(im.ctx, `INSERT INTO memberships (user_id, organization_id, role) VALUES ($1, $2, 'owner')`, ownerID, org.ID); err != nil {
				return fmt.Errorf("organization %q: %w", name, err)
			}
		}
		im.orgs[id] = org
		if isDefault, _ := row.Get("is_default"); isDefault == "t" {
			im.defaultOrg = org
		}
		im.result.Organizations = append(im.result.Organizations, org)
	}
	return nil
}

func (im *importer) materialTypes(Options) error {
	insert, err := im.tx.PrepareContext(im.ctx, `INSERT INTO material_type (name, check_interval_days, organization_id) VALUES ($1, $2, $3) RETURNING id`)
	if err != nil {
		return err
	}
	defer insert.Close()

	for _, row := range im.dump.rows("material_type") {
		org, err := im.orgOf("material type", row)
		if err != nil {
			return err
		}
		oldID, _ := row.Get("id")
		var id int
		if err := insert.QueryRowContext(im.ctx, row.nullable("name"), row.nullable("check_interval_days"), org.ID).Scan(&id); err != nil {
			return fmt.Errorf("material type %s: %w", oldID, err)
		}
		im.types[oldID] = mapped{id, org}
		org.Types++
	}
	return nil
}

func (im *importer) gear(Options) error {
	insert, err := im.tx.PrepareContext(im.ctx, `
		INSERT INTO material (tag_id, alt_name, material_type_id, created_at, active, info, production_date, organization_id)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`)
	if err != nil {
		return err
	}
	defer insert.Close()

	// RackLog finds gear by tag without regard to case, so two tags that
	// differ only in case or surrounding spaces must not arrive side by side.
	type tagKey struct {
		org *Organization
		tag string
	}
	seen := map[tagKey]string{}

	for _, row := range im.dump.rows("material") {
		oldID, _ := row.Get("id")
		org, err := im.orgOf("material", row)
		if err != nil {
			return err
		}

		// RFIDmanager kept the tag ID in "uuid".
		var tag any
		if value, _ := row.Get("uuid"); strings.TrimSpace(value) != "" {
			value = strings.TrimSpace(value)
			key := tagKey{org, strings.ToLower(value)}
			if other, ok := seen[key]; ok {
				return fmt.Errorf("materials %s and %s in %q have the same tag ID %q", other, oldID, org.Name, value)
			}
			seen[key] = oldID
			tag = value
		}

		oldType, _ := row.Get("material_type_id")
		materialType, ok := im.types[oldType]
		if !ok {
			return fmt.Errorf("material %s has material type %q, which is not in the dump", oldID, oldType)
		}
		if materialType.org != org {
			return fmt.Errorf("material %s in %q has a material type of %q", oldID, org.Name, materialType.org.Name)
		}

		var production any
		if value, _ := row.Get("production_date"); strings.TrimSpace(value) != "" {
			month, ok := convertProductionDate(value)
			if ok {
				production = month
			} else {
				im.warn("material %s (tag %v) in %q: production date %q is not a month and was left out", oldID, tag, org.Name, value)
			}
		}

		var id int
		err = insert.QueryRowContext(im.ctx, tag, row.nullable("alt_name"), materialType.id, row.nullable("created_at"),
			row.nullable("active"), row.nullable("info"), production, org.ID).Scan(&id)
		if err != nil {
			return fmt.Errorf("material %s: %w", oldID, err)
		}
		im.materials[oldID] = mapped{id, org}
		org.Materials++
	}
	return nil
}

func (im *importer) checks(Options) error {
	insert, err := im.tx.PrepareContext(im.ctx, `INSERT INTO checks (id_material, date, result, organization_id) VALUES ($1, $2, $3, $4)`)
	if err != nil {
		return err
	}
	defer insert.Close()

	for _, row := range im.dump.rows("checks") {
		oldID, _ := row.Get("id")
		oldMaterial, _ := row.Get("id_material")
		material, ok := im.materials[oldMaterial]
		if !ok {
			return fmt.Errorf("check %s belongs to material %q, which is not in the dump", oldID, oldMaterial)
		}
		result, _ := row.Get("result")
		if result != "Passed" && result != "Discarded" {
			return fmt.Errorf("check %s has the result %q, RackLog knows only Passed and Discarded", oldID, result)
		}
		if _, err := insert.ExecContext(im.ctx, material.id, row.nullable("date"), result, material.org.ID); err != nil {
			return fmt.Errorf("check %s: %w", oldID, err)
		}
		material.org.Checks++
	}
	return nil
}

func (im *importer) materialGroups(Options) error {
	// A group in RackLog needs at least two members.
	members := map[string]int{}
	for _, row := range im.dump.rows("material_group_members") {
		group, _ := row.Get("group_id")
		members[group]++
	}

	for _, row := range im.dump.rows("material_groups") {
		oldID, _ := row.Get("id")
		org, err := im.orgOf("material group", row)
		if err != nil {
			return err
		}
		if members[oldID] < 2 {
			im.warn("group %s in %q has fewer than two members and was left out", oldID, org.Name)
			continue
		}
		var id int
		err = im.tx.QueryRowContext(im.ctx, `INSERT INTO material_groups (name, created_at, organization_id) VALUES ($1, $2, $3) RETURNING id`,
			row.nullable("name"), row.nullable("created_at"), org.ID).Scan(&id)
		if err != nil {
			return fmt.Errorf("material group %s: %w", oldID, err)
		}
		im.groups[oldID] = mapped{id, org}
		org.Groups++
	}

	for _, row := range im.dump.rows("material_group_members") {
		oldID, _ := row.Get("id")
		oldGroup, _ := row.Get("group_id")
		group, ok := im.groups[oldGroup]
		if !ok {
			continue // its group was left out
		}
		oldMaterial, _ := row.Get("material_id")
		material, ok := im.materials[oldMaterial]
		if !ok || material.org != group.org {
			return fmt.Errorf("group member %s: material %q is not in the organization of its group", oldID, oldMaterial)
		}
		_, err := im.tx.ExecContext(im.ctx, `INSERT INTO material_group_members (material_id, group_id, joined_at, organization_id) VALUES ($1, $2, $3, $4)`,
			material.id, group.id, row.nullable("joined_at"), group.org.ID)
		if err != nil {
			return fmt.Errorf("group member %s: %w", oldID, err)
		}
		group.org.GroupMember++
	}
	return nil
}

var (
	monthYear = regexp.MustCompile(`^(\d{1,2})[-/.](\d{4})$`)
	yearMonth = regexp.MustCompile(`^(\d{4})[-/.](\d{1,2})$`)
)

// convertProductionDate turns RFIDmanager's "MM-YYYY" (also seen: "MM/YYYY")
// into RackLog's "YYYY-MM".
func convertProductionDate(value string) (string, bool) {
	value = strings.TrimSpace(value)
	var year, month string
	if m := monthYear.FindStringSubmatch(value); m != nil {
		month, year = m[1], m[2]
	} else if m := yearMonth.FindStringSubmatch(value); m != nil {
		year, month = m[1], m[2]
	} else {
		return "", false
	}
	if len(month) == 1 {
		month = "0" + month
	}
	if month < "01" || month > "12" {
		return "", false
	}
	return year + "-" + month, true
}
