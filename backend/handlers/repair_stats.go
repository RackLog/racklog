package handlers

// How often each piece of gear was repaired in a range, so that gear that
// needs far more repairs than the rest of its type stands out.

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"
)

// repairCount is a piece of gear with the repairs it had in a range.
type repairCount struct {
	MaterialID     int    `json:"material_id"`
	MaterialTypeID int    `json:"material_type_id"`
	MaterialType   string `json:"material_type"`
	TagID          string `json:"tag_id"`
	AltName        string `json:"alt_name"`
	// Active is false for gear that was discarded since.
	Active bool `json:"active"`
	// Count is the number of repairs in the range.
	Count int `json:"count"`
	// LastDate is the newest repair in the range.
	LastDate time.Time `json:"last_date"`
	// Parts are the parts replaced in the range, most often replaced first.
	Parts []partCount `json:"parts"`
	// CollectionID is the gear's collection, nil for none; for the report's
	// filter only.
	CollectionID *int `json:"-"`
}

// partCount is how often a part was replaced. Parts are told apart by the
// name stored with the repair, so a part removed from its type still counts.
type partCount struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

// getRepairCounts lists the gear repaired in the range, most repairs first.
// The type is the gear's current one.
func getRepairCounts(db *sql.DB, startDate, endDate time.Time, organizationID int) ([]repairCount, error) {
	rows, err := db.Query(`
        SELECT
            m.id,
            mt.id,
            mt.name,
            COALESCE(m.tag_id, ''),
            COALESCE(m.alt_name, ''),
            m.active,
            COUNT(*),
            MAX(c.date),
            m.collection_id
        FROM checks c
        JOIN material m ON c.id_material = m.id
        JOIN material_type mt ON m.material_type_id = mt.id
        WHERE c.repair AND c.date BETWEEN $1 AND $2
          AND c.organization_id = $3 AND m.organization_id = $3 AND mt.organization_id = $3
        GROUP BY m.id, mt.id, mt.name
        ORDER BY COUNT(*) DESC, MAX(c.date) DESC, m.id
    `, startDate, endDate, organizationID)
	if err != nil {
		return nil, fmt.Errorf("querying repair counts failed: %w", err)
	}
	defer rows.Close()

	repairs := []repairCount{}
	byMaterial := make(map[int]int)
	for rows.Next() {
		r := repairCount{Parts: []partCount{}}
		var collectionID sql.NullInt32
		if err := rows.Scan(&r.MaterialID, &r.MaterialTypeID, &r.MaterialType, &r.TagID, &r.AltName, &r.Active, &r.Count, &r.LastDate, &collectionID); err != nil {
			return nil, fmt.Errorf("scanning repair count failed: %w", err)
		}
		r.CollectionID = collectionOf(collectionID)
		byMaterial[r.MaterialID] = len(repairs)
		repairs = append(repairs, r)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating over repair counts: %w", err)
	}
	rows.Close()
	if len(repairs) == 0 {
		return repairs, nil
	}

	parts, err := db.Query(`
        SELECT c.id_material, cp.part_name, COUNT(*)
        FROM check_parts cp
        JOIN checks c ON cp.check_id = c.id
        WHERE c.repair AND c.date BETWEEN $1 AND $2
          AND c.organization_id = $3 AND cp.organization_id = $3
        GROUP BY c.id_material, cp.part_name
        ORDER BY c.id_material, COUNT(*) DESC, cp.part_name
    `, startDate, endDate, organizationID)
	if err != nil {
		return nil, fmt.Errorf("querying replaced parts failed: %w", err)
	}
	defer parts.Close()
	for parts.Next() {
		var materialID int
		var p partCount
		if err := parts.Scan(&materialID, &p.Name, &p.Count); err != nil {
			return nil, fmt.Errorf("scanning replaced part failed: %w", err)
		}
		// Gear missing from the counts is not of this organization.
		if i, ok := byMaterial[materialID]; ok {
			repairs[i].Parts = append(repairs[i].Parts, p)
		}
	}
	if err := parts.Err(); err != nil {
		return nil, fmt.Errorf("error iterating over replaced parts: %w", err)
	}
	return repairs, nil
}

// repairReportRows turns the repair counts into the rows of the report's
// table of repairs, with the replaced parts as each row's note, as far as
// opts wants the gear.
func repairReportRows(repairs []repairCount, opts reportOptions) (rows [][]string, notes []string) {
	for _, r := range repairs {
		if !opts.wants(r.MaterialTypeID) || !opts.wantsCollection(r.CollectionID) {
			continue
		}
		rows = append(rows, []string{clip(r.TagID, 30), clip(r.AltName, 30), r.MaterialType,
			fmt.Sprint(r.Count), r.LastDate.Format("02.01.2006")})
		parts := make([]string, 0, len(r.Parts))
		for _, p := range r.Parts {
			parts = append(parts, fmt.Sprintf("%s %d-mal", p.Name, p.Count))
		}
		notes = append(notes, strings.Join(parts, ", "))
	}
	return rows, notes
}

// getFirstCheckDate returns the UTC day of the organization's earliest
// inspection as YYYY-MM-DD, nil if it has none. As a start date it takes in
// every inspection.
func getFirstCheckDate(ctx context.Context, db *sql.DB, organizationID int) (*string, error) {
	var first sql.NullTime
	if err := db.QueryRowContext(ctx, `SELECT MIN(date) FROM checks WHERE organization_id = $1`, organizationID).Scan(&first); err != nil {
		return nil, fmt.Errorf("querying first check date failed: %w", err)
	}
	if !first.Valid {
		return nil, nil
	}
	day := first.Time.UTC().Format("2006-01-02")
	return &day, nil
}
