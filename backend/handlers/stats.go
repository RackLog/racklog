package handlers

// When gear is due for inspection, and the key numbers of organizations.
//
// The rules live here as SQL fragments so that the gear list, its filters and
// the dashboards all count the same way. They expect the gear as "m", its
// type as "mt" and lastChecksJoin as "last_checks".

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/RackLog/racklog/backend/models"
	"github.com/lib/pq"
)

// dueSoonDays is the window the dashboards call "due soon".
const dueSoonDays = 30

// lastChecksJoin joins each piece of gear's newest inspection date as
// last_checks.last_check_date. where may restrict the checks scanned, e.g.
// to some organizations; it must start with WHERE or be empty.
func lastChecksJoin(where string) string {
	return `LEFT JOIN (
    SELECT id_material, MAX(date) AS last_check_date
    FROM checks ` + where + `
    GROUP BY id_material
) last_checks ON m.id = last_checks.id_material`
}

// dueDateSQL is when the next inspection is due. NULL when the type has no
// interval or the gear was never inspected; such gear is never overdue.
const dueDateSQL = `(last_checks.last_check_date + INTERVAL '1 day' * mt.check_interval_days)`

// overdueSQL: active gear whose next inspection is in the past. Go code that
// computes is_overdue applies the same rule.
const overdueSQL = `(m.active AND ` + dueDateSQL + ` < NOW())`

// dueWithinSQL: active gear that is not overdue and becomes due within the
// number of days in the given query parameter.
func dueWithinSQL(param int) string {
	return fmt.Sprintf(`(m.active AND %s >= NOW() AND %s < NOW() + INTERVAL '1 day' * $%d)`, dueDateSQL, dueDateSQL, param)
}

// organizationStats computes the key numbers of the given organizations with
// one query per kind of number. Every requested organization is in the
// result, with zeros when it is empty.
func organizationStats(ctx context.Context, db *sql.DB, organizationIDs []int) (map[int]*models.OrgStats, error) {
	stats := make(map[int]*models.OrgStats, len(organizationIDs))
	for _, id := range organizationIDs {
		stats[id] = &models.OrgStats{}
	}
	if len(organizationIDs) == 0 {
		return stats, nil
	}
	ids := pq.Array(organizationIDs)

	rows, err := db.QueryContext(ctx, `
SELECT m.organization_id,
       COUNT(*) FILTER (WHERE m.active),
       COUNT(*) FILTER (WHERE NOT m.active),
       COUNT(*) FILTER (WHERE `+overdueSQL+`),
       COUNT(*) FILTER (WHERE `+dueWithinSQL(2)+`)
FROM material m
LEFT JOIN material_type mt ON m.material_type_id = mt.id
`+lastChecksJoin("WHERE organization_id = ANY($1)")+`
WHERE m.organization_id = ANY($1)
GROUP BY m.organization_id`, ids, dueSoonDays)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int
		var s models.OrgStats
		if err := rows.Scan(&id, &s.Active, &s.Inactive, &s.Overdue, &s.DueSoon); err != nil {
			return nil, err
		}
		if p, ok := stats[id]; ok {
			*p = s
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	counts := []struct {
		query string
		field func(*models.OrgStats) *int
	}{
		{`SELECT organization_id, COUNT(*) FROM checks
		  WHERE organization_id = ANY($1) AND date >= NOW() - INTERVAL '30 days'
		  GROUP BY organization_id`, func(s *models.OrgStats) *int { return &s.Checks30d }},
		{`SELECT organization_id, COUNT(*) FROM memberships
		  WHERE organization_id = ANY($1)
		  GROUP BY organization_id`, func(s *models.OrgStats) *int { return &s.Members }},
	}
	for _, c := range counts {
		if err := scanCounts(ctx, db, c.query, ids, stats, c.field); err != nil {
			return nil, err
		}
	}
	return stats, nil
}

func scanCounts(ctx context.Context, db *sql.DB, query string, ids any, stats map[int]*models.OrgStats, field func(*models.OrgStats) *int) error {
	rows, err := db.QueryContext(ctx, query, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, n int
		if err := rows.Scan(&id, &n); err != nil {
			return err
		}
		if s, ok := stats[id]; ok {
			*field(s) = n
		}
	}
	return rows.Err()
}
