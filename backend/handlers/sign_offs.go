package handlers

// Sign-offs: a member prepares one for a set of inspections and gets a
// one-time link; an external inspector opens it without an account and
// signs. Members may also sign with their account. See models.SignOff.

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/RackLog/racklog/backend/models"
	"github.com/RackLog/racklog/backend/validation"
	"github.com/go-chi/chi/v5"
	"github.com/lib/pq"
)

// signOffDuration is how long a sign-off link works.
const signOffDuration = 14 * 24 * time.Hour

const defaultSignOffTitle = "PSA-Prüfbericht"

// Limits of a drawn signature, see models.Signature.
const (
	signatureBoxWidth   = 1000
	signatureBoxHeight  = 400
	signatureMaxStrokes = 200
	signatureMaxPoints  = 10000
)

var (
	errSignOffNotFound    = errors.New("sign-off not found")
	errSignOffLinkInvalid = errors.New("this link is invalid, used or expired")
	errSignOffSigned      = errors.New("this sign-off is signed already")
)

// signOffColumns are read by scanSignOff; s is sign_offs.
const signOffColumns = `s.id, s.title, to_char(s.start_date, 'YYYY-MM-DD'), to_char(s.end_date, 'YYYY-MM-DD'),
	s.type_names, s.collection_names,
	(SELECT COUNT(*) FROM sign_off_items i WHERE i.sign_off_id = s.id AND i.organization_id = s.organization_id),
	s.created_by_name, s.created_at, s.expires_at, s.signed_at,
	s.signer_name, s.signer_qualification, s.signer_company, s.signer_place,
	s.signed_by_member`

// scanSignOff reads signOffColumns and then the extra columns of the row.
func scanSignOff(row interface{ Scan(...any) error }, extra ...any) (models.SignOff, error) {
	var s models.SignOff
	var typeNames, collectionNames pq.StringArray
	var signedAt sql.NullTime
	dest := []any{&s.ID, &s.Title, &s.StartDate, &s.EndDate, &typeNames, &collectionNames,
		&s.ItemCount, &s.CreatedByName, &s.CreatedAt, &s.ExpiresAt, &signedAt,
		&s.SignerName, &s.SignerQualification, &s.SignerCompany, &s.SignerPlace, &s.SignedByMember}
	err := row.Scan(append(dest, extra...)...)
	if err != nil {
		return s, err
	}
	s.TypeNames = []string(typeNames)
	if s.TypeNames == nil {
		s.TypeNames = []string{}
	}
	s.CollectionNames = []string(collectionNames)
	if s.CollectionNames == nil {
		s.CollectionNames = []string{}
	}
	if signedAt.Valid {
		s.SignedAt = &signedAt.Time
	}
	return s, nil
}

// readSignOff reads one sign-off of the organization.
func readSignOff(ctx context.Context, db *sql.DB, id, organizationID int) (models.SignOff, error) {
	return scanSignOff(db.QueryRowContext(ctx,
		`SELECT `+signOffColumns+` FROM sign_offs s WHERE s.id = $1 AND s.organization_id = $2`, id, organizationID))
}

// readSignOffItems reads what a sign-off covers, in order. withIDs leaves out
// the check and gear IDs, for the public lookup.
func readSignOffItems(ctx context.Context, db *sql.DB, signOffID, organizationID int, withIDs bool) ([]models.SignOffItem, error) {
	rows, err := db.QueryContext(ctx,
		`SELECT check_id, material_id, tag_id, alt_name, material_type, check_date, result, repair, checked_by_name
		 FROM sign_off_items WHERE sign_off_id = $1 AND organization_id = $2
		 ORDER BY position, id`, signOffID, organizationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := []models.SignOffItem{}
	for rows.Next() {
		var item models.SignOffItem
		var checkID, materialID sql.NullInt64
		if err := rows.Scan(&checkID, &materialID, &item.TagID, &item.AltName, &item.MaterialType,
			&item.CheckDate, &item.Result, &item.Repair, &item.CheckedByName); err != nil {
			return nil, err
		}
		if withIDs {
			if checkID.Valid {
				id := int(checkID.Int64)
				item.CheckID = &id
			}
			if materialID.Valid {
				id := int(materialID.Int64)
				item.MaterialID = &id
			}
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

// validateSignature checks a drawn signature against models.Signature.
func validateSignature(sig models.Signature) error {
	if len(sig.Strokes) == 0 {
		return errors.New("signature is missing")
	}
	if len(sig.Strokes) > signatureMaxStrokes {
		return errors.New("signature has too many strokes")
	}
	points := 0
	hasLine := false
	for _, stroke := range sig.Strokes {
		if len(stroke) < 2 || len(stroke)%2 != 0 {
			return errors.New("signature has an invalid stroke")
		}
		points += len(stroke) / 2
		if points > signatureMaxPoints {
			return errors.New("signature has too many points")
		}
		if len(stroke) >= 4 {
			hasLine = true
		}
		for i := 0; i < len(stroke); i += 2 {
			x, y := stroke[i], stroke[i+1]
			if x < 0 || x > signatureBoxWidth || y < 0 || y > signatureBoxHeight {
				return errors.New("signature has a point outside the box")
			}
		}
	}
	if !hasLine {
		return errors.New("signature is missing")
	}
	return nil
}

// signer is what a sign request stores, checked and trimmed.
type signer struct {
	name, qualification, company, place string
	signature                           []byte
}

// readSignRequest decodes and checks a sign request; it answers the client
// itself and returns false when the request is invalid.
func readSignRequest(w http.ResponseWriter, r *http.Request) (validation.SignOffSignRequest, signer, bool) {
	var req validation.SignOffSignRequest
	if err := validation.DecodeAndValidate(r, &req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return req, signer{}, false
	}
	if err := validateSignature(req.Signature); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return req, signer{}, false
	}
	signature, err := json.Marshal(req.Signature)
	if err != nil {
		http.Error(w, "invalid signature", http.StatusBadRequest)
		return req, signer{}, false
	}
	return req, signer{
		name:          strings.TrimSpace(req.Name),
		qualification: strings.TrimSpace(req.Qualification),
		company:       strings.TrimSpace(req.Company),
		place:         strings.TrimSpace(req.Place),
		signature:     signature,
	}, true
}

// uniqueSignOffIDs returns the IDs without duplicates, as int64 for pq.Array.
func uniqueSignOffIDs(ids []int) []int64 {
	out := []int64{}
	for _, id := range ids {
		if !slices.Contains(out, int64(id)) {
			out = append(out, int64(id))
		}
	}
	return out
}

// namesOf returns the names of the given rows of table, sorted, and false if
// one of the IDs is not of the organization. table is a constant of the caller.
func namesOf(ctx context.Context, tx *sql.Tx, table string, ids []int64, organizationID int) ([]string, bool, error) {
	names := []string{}
	if len(ids) == 0 {
		return names, true, nil
	}
	rows, err := tx.QueryContext(ctx,
		`SELECT name FROM `+table+` WHERE id = ANY($1) AND organization_id = $2 ORDER BY name`,
		pq.Array(ids), organizationID)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, false, err
		}
		names = append(names, name)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	return names, len(names) == len(ids), nil
}

// copySignOffItems copies the latest inspection of each piece of gear in the
// range into the sign-off, like getDetailedChecks, limited to the types and
// collections when given. It returns how many it copied.
const copySignOffItems = `
	INSERT INTO sign_off_items (sign_off_id, organization_id, check_id, material_id, tag_id, alt_name,
		material_type, check_date, result, repair, checked_by_name, position)
	SELECT $1, $2, l.id, m.id, COALESCE(m.tag_id, ''), COALESCE(m.alt_name, ''), mt.name,
		l.date, l.result, l.repair, COALESCE(u.name, ''),
		ROW_NUMBER() OVER (ORDER BY mt.name, COALESCE(m.tag_id, ''), COALESCE(m.alt_name, ''), m.id)
	FROM (
		SELECT DISTINCT ON (c.id_material) c.id, c.id_material, c.date, c.result, c.repair, c.checked_by
		FROM checks c
		WHERE c.date BETWEEN $3 AND $4 AND c.organization_id = $2
		ORDER BY c.id_material, c.date DESC, c.id DESC
	) l
	JOIN material m ON m.id = l.id_material AND m.organization_id = $2
	JOIN material_type mt ON mt.id = m.material_type_id AND mt.organization_id = $2
	LEFT JOIN users u ON u.id = l.checked_by
	WHERE (cardinality($5::int[]) = 0 OR m.material_type_id = ANY($5::int[]))
	  AND (cardinality($6::int[]) = 0 OR m.collection_id = ANY($6::int[]))`

// CreateSignOff prepares a sign-off (POST /sign-offs, inspectors).
func CreateSignOff(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		ctx := r.Context()
		organizationID := currentOrganizationID(r)

		var req validation.CreateSignOffRequest
		if err := validation.DecodeAndValidate(r, &req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		title := strings.TrimSpace(req.Title)
		if title == "" {
			title = defaultSignOffTitle
		}
		startDate, err := time.Parse("2006-01-02", req.StartDate)
		if err != nil {
			http.Error(w, "invalid start_date format (expected YYYY-MM-DD)", http.StatusBadRequest)
			return
		}
		endDate, err := time.Parse("2006-01-02", req.EndDate)
		if err != nil {
			http.Error(w, "invalid end_date format (expected YYYY-MM-DD)", http.StatusBadRequest)
			return
		}
		if startDate.After(endDate) {
			http.Error(w, "start_date is after end_date", http.StatusBadRequest)
			return
		}
		typeIDs := uniqueSignOffIDs(req.TypeIDs)
		collectionIDs := uniqueSignOffIDs(req.CollectionIDs)

		token, tokenHash, err := randomToken()
		if err != nil {
			serverError(w, r, err)
			return
		}

		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer tx.Rollback()

		typeNames, ok, err := namesOf(ctx, tx, "material_type", typeIDs, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		if !ok {
			http.Error(w, "material type not found", http.StatusBadRequest)
			return
		}
		collectionNames, ok, err := namesOf(ctx, tx, "collections", collectionIDs, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		if !ok {
			http.Error(w, "collection not found", http.StatusBadRequest)
			return
		}

		var createdByName string
		if err := tx.QueryRowContext(ctx, `SELECT name FROM users WHERE id = $1`, currentUserID(r)).Scan(&createdByName); err != nil {
			serverError(w, r, err)
			return
		}

		var id int
		err = tx.QueryRowContext(ctx,
			`INSERT INTO sign_offs (organization_id, token_hash, title, start_date, end_date,
				type_names, collection_names, created_by, created_by_name, expires_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
			organizationID, tokenHash, title, startDate.Format("2006-01-02"), endDate.Format("2006-01-02"),
			pq.Array(typeNames), pq.Array(collectionNames), currentUserID(r), createdByName,
			time.Now().Add(signOffDuration),
		).Scan(&id)
		if err != nil {
			serverError(w, r, err)
			return
		}

		// The end date is a whole day: include inspections made during it.
		res, err := tx.ExecContext(ctx, copySignOffItems, id, organizationID,
			startDate, endDate.Add(24*time.Hour-time.Nanosecond), pq.Array(typeIDs), pq.Array(collectionIDs))
		if err != nil {
			serverError(w, r, err)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			http.Error(w, "no inspections in this selection", http.StatusUnprocessableEntity)
			return
		}

		signOff, err := scanSignOff(tx.QueryRowContext(ctx,
			`SELECT `+signOffColumns+` FROM sign_offs s WHERE s.id = $1 AND s.organization_id = $2`, id, organizationID))
		if err != nil {
			serverError(w, r, err)
			return
		}
		if err := tx.Commit(); err != nil {
			serverError(w, r, err)
			return
		}
		signOff.Token = token
		writeJSON(w, http.StatusCreated, signOff)
	}
}

// ListSignOffs lists the organization's sign-offs (GET /sign-offs): signed
// ones and those whose link still works, newest first.
func ListSignOffs(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rows, err := getDB().QueryContext(r.Context(),
			`SELECT `+signOffColumns+` FROM sign_offs s
			 WHERE s.organization_id = $1 AND (s.signed_at IS NOT NULL OR s.expires_at > NOW())
			 ORDER BY s.created_at DESC, s.id DESC`, currentOrganizationID(r))
		if err != nil {
			serverError(w, r, err)
			return
		}
		defer rows.Close()

		signOffs := []models.SignOff{}
		for rows.Next() {
			s, err := scanSignOff(rows)
			if err != nil {
				serverError(w, r, err)
				return
			}
			signOffs = append(signOffs, s)
		}
		if err := rows.Err(); err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, signOffs)
	}
}

// signOffID reads the {id} of the route; it answers 404 itself when it is
// not a number.
func signOffID(w http.ResponseWriter, r *http.Request) (int, bool) {
	id, err := strconv.Atoi(chi.URLParam(r, "id"))
	if err != nil {
		http.Error(w, errSignOffNotFound.Error(), http.StatusNotFound)
		return 0, false
	}
	return id, true
}

// GetSignOff returns one sign-off with its items (GET /sign-offs/{id}).
func GetSignOff(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		ctx := r.Context()
		organizationID := currentOrganizationID(r)
		id, ok := signOffID(w, r)
		if !ok {
			return
		}

		var detail models.SignOffDetail
		var signature []byte
		row := db.QueryRowContext(ctx,
			`SELECT `+signOffColumns+`, s.signature FROM sign_offs s WHERE s.id = $1 AND s.organization_id = $2`,
			id, organizationID)
		var err error
		detail.SignOff, err = scanSignOff(row, &signature)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, errSignOffNotFound.Error(), http.StatusNotFound)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}
		if detail.SignedAt != nil && signature != nil {
			var sig models.Signature
			if err := json.Unmarshal(signature, &sig); err != nil {
				serverError(w, r, err)
				return
			}
			detail.Signature = &sig
		}

		detail.Items, err = readSignOffItems(ctx, db, id, organizationID, true)
		if err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, detail)
	}
}

// DeleteSignOff withdraws an unsigned sign-off (DELETE /sign-offs/{id}, inspectors).
func DeleteSignOff(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		ctx := r.Context()
		organizationID := currentOrganizationID(r)
		id, ok := signOffID(w, r)
		if !ok {
			return
		}

		res, err := db.ExecContext(ctx,
			`DELETE FROM sign_offs WHERE id = $1 AND organization_id = $2 AND signed_at IS NULL`, id, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			writeSignOffMissing(w, r, db, id, organizationID)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// writeSignOffMissing answers a change that found no unsigned sign-off: 409
// if it is signed, 404 if it does not exist in the organization or expired.
func writeSignOffMissing(w http.ResponseWriter, r *http.Request, db *sql.DB, id, organizationID int) {
	var signed bool
	err := db.QueryRowContext(r.Context(),
		`SELECT signed_at IS NOT NULL FROM sign_offs WHERE id = $1 AND organization_id = $2`,
		id, organizationID).Scan(&signed)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		http.Error(w, errSignOffNotFound.Error(), http.StatusNotFound)
	case err != nil:
		serverError(w, r, err)
	case signed:
		http.Error(w, errSignOffSigned.Error(), http.StatusConflict)
	default:
		http.Error(w, errSignOffNotFound.Error(), http.StatusNotFound)
	}
}

// SignSignOffAsMember signs with the member's account (POST /sign-offs/{id}/sign, inspectors).
func SignSignOffAsMember(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		ctx := r.Context()
		organizationID := currentOrganizationID(r)
		id, ok := signOffID(w, r)
		if !ok {
			return
		}
		_, s, ok := readSignRequest(w, r)
		if !ok {
			return
		}
		userID := currentUserID(r)
		if s.name == "" {
			if err := db.QueryRowContext(ctx, `SELECT name FROM users WHERE id = $1`, userID).Scan(&s.name); err != nil {
				serverError(w, r, err)
				return
			}
		}

		// One statement, so that two requests cannot both sign.
		res, err := db.ExecContext(ctx,
			`UPDATE sign_offs SET signed_at = NOW(), signer_user_id = $1, signed_by_member = TRUE, signer_name = $2,
				signer_qualification = $3, signer_company = $4, signer_place = $5, signature = $6
			 WHERE id = $7 AND organization_id = $8 AND signed_at IS NULL AND expires_at > NOW()`,
			userID, s.name, s.qualification, s.company, s.place, string(s.signature), id, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			writeSignOffMissing(w, r, db, id, organizationID)
			return
		}

		signOff, err := readSignOff(ctx, db, id, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, signOff)
	}
}

// LookupSignOffLink shows the holder of a link what they sign (GET /sign-off-links/lookup, public).
// It reveals only the copied columns and the organization's name.
func LookupSignOffLink(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		ctx := r.Context()

		var lookup models.SignOffLookup
		var id, organizationID int
		var typeNames, collectionNames pq.StringArray
		err := db.QueryRowContext(ctx,
			`SELECT s.id, s.organization_id, o.name, s.title,
				to_char(s.start_date, 'YYYY-MM-DD'), to_char(s.end_date, 'YYYY-MM-DD'),
				s.type_names, s.collection_names, s.created_by_name, s.expires_at
			 FROM sign_offs s JOIN organizations o ON o.id = s.organization_id
			 WHERE s.token_hash = $1 AND s.signed_at IS NULL AND s.expires_at > NOW()`,
			hashToken(r.URL.Query().Get("token")),
		).Scan(&id, &organizationID, &lookup.OrganizationName, &lookup.Title, &lookup.StartDate, &lookup.EndDate,
			&typeNames, &collectionNames, &lookup.CreatedByName, &lookup.ExpiresAt)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, errSignOffLinkInvalid.Error(), http.StatusNotFound)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}
		lookup.TypeNames = append([]string{}, typeNames...)
		lookup.CollectionNames = append([]string{}, collectionNames...)

		lookup.Items, err = readSignOffItems(ctx, db, id, organizationID, false)
		if err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, lookup)
	}
}

// SignSignOffLink signs through the link (POST /sign-off-links/sign, public).
func SignSignOffLink(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		db := getDB()
		ctx := r.Context()
		req, s, ok := readSignRequest(w, r)
		if !ok {
			return
		}
		if s.name == "" {
			http.Error(w, "name is required", http.StatusBadRequest)
			return
		}

		// One statement: the link works exactly once, also for requests
		// that arrive at the same time.
		var id, organizationID int
		err := db.QueryRowContext(ctx,
			`UPDATE sign_offs SET signed_at = NOW(), signer_name = $1,
				signer_qualification = $2, signer_company = $3, signer_place = $4, signature = $5
			 WHERE token_hash = $6 AND signed_at IS NULL AND expires_at > NOW()
			 RETURNING id, organization_id`,
			s.name, s.qualification, s.company, s.place, string(s.signature), hashToken(req.Token),
		).Scan(&id, &organizationID)
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, errSignOffLinkInvalid.Error(), http.StatusNotFound)
			return
		}
		if err != nil {
			serverError(w, r, err)
			return
		}

		signOff, err := readSignOff(ctx, db, id, organizationID)
		if err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, signOff)
	}
}
