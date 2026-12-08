package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/RackLog/racklog/backend/handlers"
	"github.com/RackLog/racklog/backend/models"
)

// signOffSetup is an organization of its own with gear checked in March 2024:
//
//	SO-A1  Alpha, Nord  2024-02-28, 2024-03-01, 2024-03-10 23:30 (Discarded, by the owner), 2024-03-11 00:30
//	SO-A2  Alpha, Süd   2024-03-05
//	SO-A3  Alpha, Nord  2024-03-02 repair, inactive
//	SO-B1  Beta,  Nord  2024-03-05
//	SO-A0  Alpha, Nord  2024-02-28
//
// Every piece also has its first inspection today, outside the range.
type signOffSetup struct {
	token        string
	organization int
	userID       int
	alpha, beta  int
	nord, sued   int
	gear         map[string]int
	checks       map[string]int // the check each piece should be signed off with
}

func newSignOffSetup(t *testing.T) signOffSetup {
	t.Helper()
	f := signOffSetup{gear: map[string]int{}, checks: map[string]int{}}
	f.token, f.organization = mustRegister(uniqueEmail("signoff"), "Sign-off organization")
	as := func(method, path string, body, out any) int {
		return callAs(t, f.token, f.organization, method, path, body, out)
	}
	var me struct {
		User models.User `json:"user"`
	}
	json.Unmarshal(send(http.MethodGet, "/me", f.token, 0, nil).Body.Bytes(), &me)
	f.userID = me.User.ID

	for name, id := range map[string]*int{"Alpha": &f.alpha, "Beta": &f.beta} {
		var mt models.MaterialType
		wantStatus(t, "create type", http.StatusOK, as(http.MethodPost, "/material-types", map[string]any{"name": name}, &mt))
		*id = mt.ID
	}
	for name, id := range map[string]*int{"Nord": &f.nord, "Süd": &f.sued} {
		var c models.Collection
		wantStatus(t, "create collection", http.StatusCreated, as(http.MethodPost, "/collections", map[string]any{"name": name}, &c))
		*id = c.ID
	}
	for _, g := range []struct {
		tag            string
		typeID, collID int
	}{
		{"SO-A1", f.alpha, f.nord}, {"SO-A2", f.alpha, f.sued}, {"SO-A3", f.alpha, f.nord},
		{"SO-B1", f.beta, f.nord}, {"SO-A0", f.alpha, f.nord},
	} {
		var m models.MaterialDetail
		wantStatus(t, "create material", http.StatusCreated, as(http.MethodPost, "/materials", map[string]any{
			"tag_id": g.tag, "alt_name": "Alt " + g.tag, "material_type_id": g.typeID, "collection_id": g.collID,
		}, &m))
		f.gear[g.tag] = m.ID
	}

	addCheck := func(tag, date, result string, repair bool, checkedBy any) int {
		var id int
		err := testDB.QueryRow(`INSERT INTO checks (date, result, id_material, organization_id, checked_by, repair, note)
			VALUES ($1, $2, $3, $4, $5, $6, '') RETURNING id`,
			date, result, f.gear[tag], f.organization, checkedBy, repair).Scan(&id)
		if err != nil {
			t.Fatalf("insert check: %v", err)
		}
		return id
	}
	addCheck("SO-A1", "2024-02-28T10:00:00Z", "Passed", false, nil)
	addCheck("SO-A1", "2024-03-01T00:00:00Z", "Passed", false, nil)
	f.checks["SO-A1"] = addCheck("SO-A1", "2024-03-10T23:30:00Z", "Discarded", false, f.userID)
	addCheck("SO-A1", "2024-03-11T00:30:00Z", "Passed", false, nil)
	f.checks["SO-A2"] = addCheck("SO-A2", "2024-03-05T12:00:00Z", "Passed", false, nil)
	f.checks["SO-A3"] = addCheck("SO-A3", "2024-03-02T12:00:00Z", "Passed", true, nil)
	f.checks["SO-B1"] = addCheck("SO-B1", "2024-03-05T12:00:00Z", "Passed", false, nil)
	addCheck("SO-A0", "2024-02-28T12:00:00Z", "Passed", false, nil)
	if _, err := testDB.Exec(`UPDATE material SET active = FALSE WHERE id = $1`, f.gear["SO-A3"]); err != nil {
		t.Fatalf("deactivate: %v", err)
	}
	return f
}

func (f signOffSetup) as(t *testing.T, method, path string, body, out any) int {
	t.Helper()
	return callAs(t, f.token, f.organization, method, path, body, out)
}

// create prepares a sign-off of Alpha in Nord, 2024-03-01 to 2024-03-10.
func (f signOffSetup) create(t *testing.T) models.SignOff {
	t.Helper()
	var s models.SignOff
	wantStatus(t, "create sign-off", http.StatusCreated, f.as(t, http.MethodPost, "/sign-offs", map[string]any{
		"title": "  Frühjahr  ", "start_date": "2024-03-01", "end_date": "2024-03-10",
		"type_ids": []int{f.alpha}, "collection_ids": []int{f.nord, f.nord},
	}, &s))
	if s.Token == "" {
		t.Fatal("a new sign-off should carry its token")
	}
	return s
}

func goodSignature() models.Signature {
	return models.Signature{Strokes: [][]int{{0, 0, 1000, 400, 500, 200}, {10, 10}}}
}

func signRequest(token, name string, sig models.Signature) map[string]any {
	return map[string]any{
		"token": token, "name": name, "qualification": " Sachkundiger ", "company": "Prüf GmbH", "place": "Berlin",
		"signature": sig,
	}
}

func TestSignOffCreateCopiesTheLatestCheckPerGear(t *testing.T) {
	f := newSignOffSetup(t)
	s := f.create(t)

	if s.Title != "Frühjahr" || s.StartDate != "2024-03-01" || s.EndDate != "2024-03-10" {
		t.Errorf("header: %+v", s)
	}
	if s.ItemCount != 2 || s.CreatedByName != "Test User" || s.SignedAt != nil {
		t.Errorf("count, creator or signed: %+v", s)
	}
	if strings.Join(s.TypeNames, ",") != "Alpha" || strings.Join(s.CollectionNames, ",") != "Nord" {
		t.Errorf("names: %v %v", s.TypeNames, s.CollectionNames)
	}
	if d := time.Until(s.ExpiresAt); d < 13*24*time.Hour || d > 15*24*time.Hour {
		t.Errorf("expires_at: %v", s.ExpiresAt)
	}

	var detail models.SignOffDetail
	wantStatus(t, "get", http.StatusOK, f.as(t, http.MethodGet, fmt.Sprintf("/sign-offs/%d", s.ID), nil, &detail))
	if detail.Token != "" {
		t.Error("the token must only come back when the sign-off is created")
	}
	if detail.Signature != nil {
		t.Error("an unsigned sign-off has no signature")
	}
	if len(detail.Items) != 2 {
		t.Fatalf("want 2 items, got %+v", detail.Items)
	}
	a1, a3 := detail.Items[0], detail.Items[1]
	if a1.TagID != "SO-A1" || a3.TagID != "SO-A3" {
		t.Fatalf("items out of order: %+v", detail.Items)
	}
	if a1.CheckID == nil || *a1.CheckID != f.checks["SO-A1"] || a1.MaterialID == nil || *a1.MaterialID != f.gear["SO-A1"] {
		t.Errorf("SO-A1 should be signed off with its check of the end day: %+v", a1)
	}
	if a1.Result != "Discarded" || a1.AltName != "Alt SO-A1" || a1.MaterialType != "Alpha" || a1.CheckedByName != "Test User" ||
		!a1.CheckDate.Equal(time.Date(2024, 3, 10, 23, 30, 0, 0, time.UTC)) {
		t.Errorf("SO-A1 copy: %+v", a1)
	}
	if a3.CheckID == nil || *a3.CheckID != f.checks["SO-A3"] || !a3.Repair || a3.CheckedByName != "" {
		t.Errorf("SO-A3 (inactive, repair) copy: %+v", a3)
	}

	t.Run("all types and collections", func(t *testing.T) {
		var all models.SignOff
		wantStatus(t, "create", http.StatusCreated, f.as(t, http.MethodPost, "/sign-offs",
			map[string]any{"start_date": "2024-03-01", "end_date": "2024-03-10"}, &all))
		if all.ItemCount != 4 || all.Title != "PSA-Prüfbericht" || len(all.TypeNames) != 0 || len(all.CollectionNames) != 0 {
			t.Errorf("want 4 items under the default title without names, got %+v", all)
		}
	})

	t.Run("list shows newest first without tokens", func(t *testing.T) {
		var list []models.SignOff
		wantStatus(t, "list", http.StatusOK, f.as(t, http.MethodGet, "/sign-offs", nil, &list))
		if len(list) != 2 || list[1].ID != s.ID || list[0].ItemCount != 4 {
			t.Fatalf("list: %+v", list)
		}
		for _, l := range list {
			if l.Token != "" {
				t.Error("the list must not carry tokens")
			}
		}
	})
}

func TestSignOffCreateRefusesBadSelections(t *testing.T) {
	f := newSignOffSetup(t)
	otherToken, otherOrganization := mustRegister(uniqueEmail("signoff-other"), "Other sign-off organization")
	var foreignType models.MaterialType
	wantStatus(t, "create foreign type", http.StatusOK, callAs(t, otherToken, otherOrganization, http.MethodPost,
		"/material-types", map[string]any{"name": "Foreign"}, &foreignType))
	var foreignCollection models.Collection
	wantStatus(t, "create foreign collection", http.StatusCreated, callAs(t, otherToken, otherOrganization, http.MethodPost,
		"/collections", map[string]any{"name": "Foreign"}, &foreignCollection))

	for _, c := range []struct {
		name string
		body map[string]any
		want int
	}{
		{"empty selection", map[string]any{"start_date": "2023-01-01", "end_date": "2023-01-31"}, http.StatusUnprocessableEntity},
		{"type without checks in range", map[string]any{"start_date": "2024-03-01", "end_date": "2024-03-10",
			"type_ids": []int{f.beta}, "collection_ids": []int{f.sued}}, http.StatusUnprocessableEntity},
		{"foreign type", map[string]any{"start_date": "2024-03-01", "end_date": "2024-03-10",
			"type_ids": []int{f.alpha, foreignType.ID}}, http.StatusBadRequest},
		{"foreign collection", map[string]any{"start_date": "2024-03-01", "end_date": "2024-03-10",
			"collection_ids": []int{foreignCollection.ID}}, http.StatusBadRequest},
		{"bad date", map[string]any{"start_date": "01.03.2024", "end_date": "2024-03-10"}, http.StatusBadRequest},
		{"start after end", map[string]any{"start_date": "2024-03-11", "end_date": "2024-03-10"}, http.StatusBadRequest},
		{"missing date", map[string]any{"start_date": "2024-03-01"}, http.StatusBadRequest},
	} {
		t.Run(c.name, func(t *testing.T) {
			wantStatus(t, c.name, c.want, f.as(t, http.MethodPost, "/sign-offs", c.body, nil))
		})
	}
	var list []models.SignOff
	wantStatus(t, "list", http.StatusOK, f.as(t, http.MethodGet, "/sign-offs", nil, &list))
	if list == nil || len(list) != 0 {
		t.Errorf("refused sign-offs must not be stored, and the list is [] not null: %+v", list)
	}
}

func TestSignOffThroughTheLink(t *testing.T) {
	f := newSignOffSetup(t)
	s := f.create(t)

	rec := send(http.MethodGet, "/sign-off-links/lookup?token="+s.Token, "", 0, nil)
	wantStatus(t, "lookup", http.StatusOK, rec.Code)
	body := rec.Body.String()
	for _, leak := range []string{"check_id", "material_id", `"id"`, "organization_id", "@racklog.test", "token"} {
		if strings.Contains(body, leak) {
			t.Errorf("the public lookup must not show %s: %s", leak, body)
		}
	}
	var lookup models.SignOffLookup
	json.Unmarshal(rec.Body.Bytes(), &lookup)
	if lookup.OrganizationName != "Sign-off organization" || lookup.Title != "Frühjahr" || len(lookup.Items) != 2 ||
		lookup.Items[0].TagID != "SO-A1" || lookup.CreatedByName != "Test User" {
		t.Errorf("lookup: %+v", lookup)
	}

	wantStatus(t, "sign without name", http.StatusBadRequest,
		send(http.MethodPost, "/sign-off-links/sign", "", 0, signRequest(s.Token, "   ", goodSignature())).Code)

	rec = send(http.MethodPost, "/sign-off-links/sign", "", 0, signRequest(s.Token, "  Erika Prüfer ", goodSignature()))
	wantStatus(t, "sign", http.StatusOK, rec.Code)
	var signed models.SignOff
	json.Unmarshal(rec.Body.Bytes(), &signed)
	if signed.SignedAt == nil || signed.SignerName != "Erika Prüfer" || signed.SignerQualification != "Sachkundiger" ||
		signed.SignerCompany != "Prüf GmbH" || signed.SignerPlace != "Berlin" || signed.SignedByMember || signed.Token != "" {
		t.Errorf("signed: %+v", signed)
	}
	var signerUser *int
	testDB.QueryRow(`SELECT signer_user_id FROM sign_offs WHERE id = $1`, s.ID).Scan(&signerUser)
	if signerUser != nil {
		t.Error("a signature through the link has no signer account")
	}

	wantStatus(t, "lookup after signing", http.StatusNotFound,
		send(http.MethodGet, "/sign-off-links/lookup?token="+s.Token, "", 0, nil).Code)
	wantStatus(t, "sign twice", http.StatusNotFound,
		send(http.MethodPost, "/sign-off-links/sign", "", 0, signRequest(s.Token, "Mallory", goodSignature())).Code)
	wantStatus(t, "member signs a signed one", http.StatusConflict,
		f.as(t, http.MethodPost, fmt.Sprintf("/sign-offs/%d/sign", s.ID), signRequest("", "", goodSignature()), nil))

	var detail models.SignOffDetail
	wantStatus(t, "get", http.StatusOK, f.as(t, http.MethodGet, fmt.Sprintf("/sign-offs/%d", s.ID), nil, &detail))
	if detail.SignerName != "Erika Prüfer" || detail.Signature == nil || len(detail.Signature.Strokes) != 2 {
		t.Errorf("detail after signing: %+v", detail)
	}

	wantStatus(t, "unknown token", http.StatusNotFound,
		send(http.MethodGet, "/sign-off-links/lookup?token=nope", "", 0, nil).Code)
	wantStatus(t, "no token", http.StatusNotFound,
		send(http.MethodGet, "/sign-off-links/lookup", "", 0, nil).Code)
}

func TestSignOffLinkWorksOnceAtTheSameTime(t *testing.T) {
	f := newSignOffSetup(t)
	s := f.create(t)

	const n = 8
	codes := make([]int, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i] = send(http.MethodPost, "/sign-off-links/sign", "", 0,
				signRequest(s.Token, fmt.Sprintf("Signer %d", i), goodSignature())).Code
		}()
	}
	wg.Wait()
	ok := 0
	for _, c := range codes {
		switch c {
		case http.StatusOK:
			ok++
		case http.StatusNotFound:
		default:
			t.Errorf("unexpected status %d", c)
		}
	}
	if ok != 1 {
		t.Errorf("want exactly one signature, got %d: %v", ok, codes)
	}
}

func TestSignOffLinkExpires(t *testing.T) {
	f := newSignOffSetup(t)
	s := f.create(t)
	if _, err := testDB.Exec(`UPDATE sign_offs SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, s.ID); err != nil {
		t.Fatal(err)
	}

	wantStatus(t, "lookup", http.StatusNotFound, send(http.MethodGet, "/sign-off-links/lookup?token="+s.Token, "", 0, nil).Code)
	wantStatus(t, "sign", http.StatusNotFound,
		send(http.MethodPost, "/sign-off-links/sign", "", 0, signRequest(s.Token, "Late", goodSignature())).Code)
	wantStatus(t, "member sign", http.StatusNotFound,
		f.as(t, http.MethodPost, fmt.Sprintf("/sign-offs/%d/sign", s.ID), signRequest("", "", goodSignature()), nil))

	var list []models.SignOff
	wantStatus(t, "list", http.StatusOK, f.as(t, http.MethodGet, "/sign-offs", nil, &list))
	if len(list) != 0 {
		t.Errorf("an expired unsigned sign-off is not listed: %+v", list)
	}
	wantStatus(t, "withdraw expired", http.StatusNoContent,
		f.as(t, http.MethodDelete, fmt.Sprintf("/sign-offs/%d", s.ID), nil, nil))
}

func TestSignOffRefusesBadSignatures(t *testing.T) {
	f := newSignOffSetup(t)
	s := f.create(t)

	tooManyStrokes := make([][]int, 201)
	for i := range tooManyStrokes {
		tooManyStrokes[i] = []int{1, 1, 2, 2}
	}
	tooManyPoints := make([][]int, 0, 2)
	for range 2 {
		stroke := make([]int, 2*5001)
		tooManyPoints = append(tooManyPoints, stroke)
	}
	for _, c := range []struct {
		name string
		sig  models.Signature
	}{
		{"none", models.Signature{}},
		{"empty stroke", models.Signature{Strokes: [][]int{{}}}},
		{"only dots", models.Signature{Strokes: [][]int{{5, 5}, {6, 6}}}},
		{"odd stroke", models.Signature{Strokes: [][]int{{0, 0, 10}}}},
		{"x outside", models.Signature{Strokes: [][]int{{0, 0, 1001, 10}}}},
		{"y outside", models.Signature{Strokes: [][]int{{0, 0, 10, 401}}}},
		{"negative", models.Signature{Strokes: [][]int{{-1, 0, 10, 10}}}},
		{"too many strokes", models.Signature{Strokes: tooManyStrokes}},
		{"too many points", models.Signature{Strokes: tooManyPoints}},
	} {
		t.Run(c.name, func(t *testing.T) {
			wantStatus(t, "link", http.StatusBadRequest,
				send(http.MethodPost, "/sign-off-links/sign", "", 0, signRequest(s.Token, "Name", c.sig)).Code)
			wantStatus(t, "member", http.StatusBadRequest,
				f.as(t, http.MethodPost, fmt.Sprintf("/sign-offs/%d/sign", s.ID), signRequest("", "Name", c.sig), nil))
		})
	}
	wantStatus(t, "too long name", http.StatusBadRequest, send(http.MethodPost, "/sign-off-links/sign", "", 0,
		signRequest(s.Token, strings.Repeat("ä", 101), goodSignature())).Code)

	wantStatus(t, "still open", http.StatusOK, send(http.MethodGet, "/sign-off-links/lookup?token="+s.Token, "", 0, nil).Code)
}

func TestSignOffAsMember(t *testing.T) {
	f := newSignOffSetup(t)
	s := f.create(t)
	path := fmt.Sprintf("/sign-offs/%d/sign", s.ID)

	var signed models.SignOff
	wantStatus(t, "sign", http.StatusOK, f.as(t, http.MethodPost, path, signRequest("", " ", goodSignature()), &signed))
	if signed.SignerName != "Test User" || !signed.SignedByMember || signed.SignedAt == nil || signed.Token != "" {
		t.Errorf("signed: %+v", signed)
	}
	var signerUser int
	testDB.QueryRow(`SELECT signer_user_id FROM sign_offs WHERE id = $1`, s.ID).Scan(&signerUser)
	if signerUser != f.userID {
		t.Errorf("signer_user_id: want %d, got %d", f.userID, signerUser)
	}

	wantStatus(t, "sign twice", http.StatusConflict, f.as(t, http.MethodPost, path, signRequest("", "Other", goodSignature()), nil))
	wantStatus(t, "link after member signed", http.StatusNotFound,
		send(http.MethodGet, "/sign-off-links/lookup?token="+s.Token, "", 0, nil).Code)
	wantStatus(t, "unknown", http.StatusNotFound,
		f.as(t, http.MethodPost, "/sign-offs/999999999/sign", signRequest("", "", goodSignature()), nil))

	var detail models.SignOffDetail
	f.as(t, http.MethodGet, fmt.Sprintf("/sign-offs/%d", s.ID), nil, &detail)
	if detail.SignerName != "Test User" {
		t.Errorf("the second signature must not change the first: %+v", detail.SignOff)
	}
}

// A sign-off a member signed with their account stays one after that
// account is deleted.
func TestSignOffAsMemberOutlivesTheAccount(t *testing.T) {
	f := newSignOffSetup(t)
	s := f.create(t)
	inspector := joinOrganization(t, f.token, f.organization, handlers.RoleInspector)
	var me struct {
		User models.User `json:"user"`
	}
	json.Unmarshal(send(http.MethodGet, "/me", inspector, 0, nil).Body.Bytes(), &me)

	wantStatus(t, "sign", http.StatusOK, callAs(t, inspector, f.organization, http.MethodPost,
		fmt.Sprintf("/sign-offs/%d/sign", s.ID), signRequest("", "", goodSignature()), nil))
	if _, err := testDB.Exec(`DELETE FROM users WHERE id = $1`, me.User.ID); err != nil {
		t.Fatalf("delete the signer: %v", err)
	}

	var detail models.SignOffDetail
	wantStatus(t, "read", http.StatusOK, f.as(t, http.MethodGet, fmt.Sprintf("/sign-offs/%d", s.ID), nil, &detail))
	if !detail.SignedByMember || detail.SignerName != "Joined inspector" {
		t.Errorf("after the account was deleted: %+v", detail.SignOff)
	}
	var signerUser sql.NullInt64
	testDB.QueryRow(`SELECT signer_user_id FROM sign_offs WHERE id = $1`, s.ID).Scan(&signerUser)
	if signerUser.Valid {
		t.Errorf("signer_user_id should be NULL, is %d", signerUser.Int64)
	}

	// The PDF reads the same column to say how it was signed.
	wantStatus(t, "pdf", http.StatusOK,
		send(http.MethodGet, fmt.Sprintf("/sign-offs/%d/pdf", s.ID), f.token, f.organization, nil).Code)
}

func TestSignOffRolesAndOrganizations(t *testing.T) {
	f := newSignOffSetup(t)
	s := f.create(t)
	idPath := fmt.Sprintf("/sign-offs/%d", s.ID)

	viewer := joinOrganization(t, f.token, f.organization, handlers.RoleViewer)
	wantStatus(t, "viewer prepares", http.StatusForbidden, callAs(t, viewer, f.organization, http.MethodPost, "/sign-offs",
		map[string]any{"start_date": "2024-03-01", "end_date": "2024-03-10"}, nil))
	wantStatus(t, "viewer signs", http.StatusForbidden,
		callAs(t, viewer, f.organization, http.MethodPost, idPath+"/sign", signRequest("", "", goodSignature()), nil))
	wantStatus(t, "viewer withdraws", http.StatusForbidden, callAs(t, viewer, f.organization, http.MethodDelete, idPath, nil, nil))
	var list []models.SignOff
	wantStatus(t, "viewer lists", http.StatusOK, callAs(t, viewer, f.organization, http.MethodGet, "/sign-offs", nil, &list))
	if len(list) != 1 {
		t.Errorf("viewer list: %+v", list)
	}
	wantStatus(t, "viewer reads", http.StatusOK, callAs(t, viewer, f.organization, http.MethodGet, idPath, nil, nil))

	otherToken, otherOrganization := mustRegister(uniqueEmail("signoff-foreign"), "Foreign sign-off organization")
	other := func(method, path string, body any) int {
		return callAs(t, otherToken, otherOrganization, method, path, body, nil)
	}
	wantStatus(t, "foreign read", http.StatusNotFound, other(http.MethodGet, idPath, nil))
	wantStatus(t, "foreign withdraw", http.StatusNotFound, other(http.MethodDelete, idPath, nil))
	wantStatus(t, "foreign sign", http.StatusNotFound, other(http.MethodPost, idPath+"/sign", signRequest("", "", goodSignature())))
	var foreignList []models.SignOff
	wantStatus(t, "foreign list", http.StatusOK, callAs(t, otherToken, otherOrganization, http.MethodGet, "/sign-offs", nil, &foreignList))
	if len(foreignList) != 0 {
		t.Errorf("another organization must not list it: %+v", foreignList)
	}
	wantStatus(t, "still there", http.StatusOK, f.as(t, http.MethodGet, idPath, nil, nil))
	wantStatus(t, "not a number", http.StatusNotFound, f.as(t, http.MethodGet, "/sign-offs/abc", nil, nil))
}

func TestSignOffWithdraw(t *testing.T) {
	f := newSignOffSetup(t)
	unsigned := f.create(t)
	signed := f.create(t)
	wantStatus(t, "sign", http.StatusOK, f.as(t, http.MethodPost, fmt.Sprintf("/sign-offs/%d/sign", signed.ID),
		signRequest("", "", goodSignature()), nil))

	wantStatus(t, "withdraw unsigned", http.StatusNoContent,
		f.as(t, http.MethodDelete, fmt.Sprintf("/sign-offs/%d", unsigned.ID), nil, nil))
	wantStatus(t, "gone", http.StatusNotFound, f.as(t, http.MethodGet, fmt.Sprintf("/sign-offs/%d", unsigned.ID), nil, nil))
	wantStatus(t, "withdraw again", http.StatusNotFound,
		f.as(t, http.MethodDelete, fmt.Sprintf("/sign-offs/%d", unsigned.ID), nil, nil))
	wantStatus(t, "link of a withdrawn one", http.StatusNotFound,
		send(http.MethodGet, "/sign-off-links/lookup?token="+unsigned.Token, "", 0, nil).Code)
	wantStatus(t, "withdraw signed", http.StatusConflict,
		f.as(t, http.MethodDelete, fmt.Sprintf("/sign-offs/%d", signed.ID), nil, nil))
}

func TestSignOffSurvivesDeletedGear(t *testing.T) {
	f := newSignOffSetup(t)
	s := f.create(t)
	wantStatus(t, "sign", http.StatusOK,
		send(http.MethodPost, "/sign-off-links/sign", "", 0, signRequest(s.Token, "Erika", goodSignature())).Code)

	wantStatus(t, "delete gear", http.StatusOK,
		f.as(t, http.MethodDelete, fmt.Sprintf("/materials/%d", f.gear["SO-A1"]), nil, nil))

	var detail models.SignOffDetail
	wantStatus(t, "get", http.StatusOK, f.as(t, http.MethodGet, fmt.Sprintf("/sign-offs/%d", s.ID), nil, &detail))
	if len(detail.Items) != 2 || detail.ItemCount != 2 {
		t.Fatalf("items after deleting gear: %+v", detail.Items)
	}
	a1 := detail.Items[0]
	if a1.TagID != "SO-A1" || a1.CheckID != nil || a1.MaterialID != nil || a1.Result != "Discarded" {
		t.Errorf("the copy should stay, without IDs: %+v", a1)
	}
	if detail.Items[1].CheckID == nil {
		t.Error("the other item keeps its IDs")
	}
}
