package main

// API tests. They need a PostgreSQL database, because the schema migrations
// use PostgreSQL syntax:
//
//	TEST_DATABASE_URL="host=localhost user=... password=... dbname=... sslmode=disable" go test ./...
//
// Without TEST_DATABASE_URL the tests are skipped. They register users with
// unique email addresses and work in organizations of their own, which are
// removed afterwards, so other data in the database stays untouched. Do not
// point them at a production database anyway.

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/RackLog/racklog/backend/catalog"
	"github.com/RackLog/racklog/backend/database"
	"github.com/RackLog/racklog/backend/handlers"
	"github.com/RackLog/racklog/backend/models"
)

const testPassword = "test-password"

var (
	testRouter http.Handler
	testDB     *sql.DB
	// The owner most tests act as, and their organization.
	testEmail        string
	testToken        string
	testOrganization int
	// Everything the tests created, for cleanup.
	createdEmails []string
)

func TestMain(m *testing.M) {
	dbSource := os.Getenv("TEST_DATABASE_URL")
	if dbSource == "" {
		fmt.Println("skipping API tests: TEST_DATABASE_URL is not set")
		os.Exit(0)
	}

	os.Setenv("JWT_SECRET", "test-secret-with-at-least-32-characters")
	os.Setenv("ALLOW_REGISTRATION", "true")
	handlers.LoadConfig()
	// All requests of the tests come from one address.
	handlers.RateLimitsEnabled = false

	db, err := database.InitDB("postgres", dbSource)
	if err != nil {
		log.Fatalf("Failed to open the test database: %v", err)
	}
	if err := database.Migrate(db); err != nil {
		log.Fatalf("Failed to apply migrations: %v", err)
	}
	testDB = db
	testRouter = newRouter(func() *sql.DB { return db })

	testEmail = uniqueEmail("owner")
	testToken, testOrganization = mustRegister(testEmail, "Test organization")

	exitCode := m.Run()

	cleanup(db)
	db.Close()
	os.Exit(exitCode)
}

func uniqueEmail(prefix string) string {
	return fmt.Sprintf("%s-%d@racklog.test", prefix, time.Now().UnixNano())
}

// send performs a request without any headers of its own.
func send(method, path, token string, organization int, body any) *httptest.ResponseRecorder {
	var payload bytes.Buffer
	if body != nil {
		json.NewEncoder(&payload).Encode(body)
	}
	req := httptest.NewRequest(method, "/api"+path, &payload)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if organization != 0 {
		req.Header.Set("X-Organization-ID", strconv.Itoa(organization))
	}
	rec := httptest.NewRecorder()
	testRouter.ServeHTTP(rec, req)
	return rec
}

func tokenFrom(rec *httptest.ResponseRecorder) string {
	var resp handlers.LoginResponse
	json.Unmarshal(rec.Body.Bytes(), &resp)
	return resp.AccessToken
}

func login(email, password string) string {
	return tokenFrom(send(http.MethodPost, "/login", "", 0, map[string]string{"email": email, "password": password}))
}

// organizationsOf returns the organizations of the user, by name.
func organizationsOf(token string) map[string]models.UserOrganization {
	var me struct {
		Organizations []models.UserOrganization `json:"organizations"`
	}
	json.Unmarshal(send(http.MethodGet, "/me", token, 0, nil).Body.Bytes(), &me)
	byName := map[string]models.UserOrganization{}
	for _, o := range me.Organizations {
		byName[o.Name] = o
	}
	return byName
}

// mustRegister creates a user with an organization of their own.
func mustRegister(email, organization string) (token string, organizationID int) {
	createdEmails = append(createdEmails, email)
	rec := send(http.MethodPost, "/register", "", 0, map[string]string{
		"email": email, "name": "Test User", "password": testPassword, "organization_name": organization,
	})
	token = tokenFrom(rec)
	if rec.Code != http.StatusCreated || token == "" {
		log.Fatalf("Failed to register %s: %d %s", email, rec.Code, rec.Body.String())
	}
	return token, organizationsOf(token)[organization].ID
}

func cleanup(db *sql.DB) {
	for _, email := range createdEmails {
		var userID int
		if db.QueryRow(`SELECT id FROM users WHERE email = $1`, email).Scan(&userID) != nil {
			continue
		}
		// What the admin area keeps about the user.
		db.Exec(`DELETE FROM instance_invitations WHERE created_by = $1 OR redeemed_by = $1`, userID)
		db.Exec(`DELETE FROM admin_events WHERE actor_id = $1 OR target_user_id = $1`, userID)
		// Organizations this user owns, with everything in them. Children
		// first, because of the foreign keys.
		for _, table := range []string{"material_group_members", "material_groups", "checks", "material", "material_type"} {
			db.Exec("DELETE FROM "+table+" WHERE organization_id IN (SELECT organization_id FROM memberships WHERE user_id = $1 AND role = 'owner')", userID)
		}
		db.Exec(`DELETE FROM organizations WHERE id IN (SELECT organization_id FROM memberships WHERE user_id = $1 AND role = 'owner')`, userID)
		db.Exec(`DELETE FROM users WHERE id = $1`, userID)
	}
}

// call sends a request as the test owner in the test organization. A non-nil body is
// sent as JSON, and a non-nil out receives the decoded JSON response.
func call(t *testing.T, method, path string, body, out any) int {
	t.Helper()

	rec := send(method, path, testToken, testOrganization, body)

	if out != nil && rec.Code < 300 {
		if err := json.Unmarshal(rec.Body.Bytes(), out); err != nil {
			t.Fatalf("%s %s: decode response %q: %v", method, path, rec.Body.String(), err)
		}
	}
	return rec.Code
}

func wantStatus(t *testing.T, what string, want, got int) {
	t.Helper()
	if got != want {
		t.Fatalf("%s: want status %d, got %d", what, want, got)
	}
}

func createType(t *testing.T, name string, intervalDays int) models.MaterialType {
	t.Helper()
	var created models.MaterialType
	code := call(t, http.MethodPost, "/material-types",
		map[string]any{"name": name, "check_interval_days": intervalDays}, &created)
	wantStatus(t, "create material type", http.StatusOK, code)
	return created
}

func createMaterial(t *testing.T, tagID string, typeID int, checkDate string) models.MaterialDetail {
	t.Helper()
	var created models.MaterialDetail
	code := call(t, http.MethodPost, "/materials", map[string]any{
		"tag_id":             tagID,
		"alt_name":           "Test " + tagID,
		"material_type_id":   typeID,
		"initial_check_date": checkDate,
	}, &created)
	wantStatus(t, "create material", http.StatusCreated, code)
	return created
}

func getMaterial(t *testing.T, id int) models.MaterialDetail {
	t.Helper()
	var detail models.MaterialDetail
	wantStatus(t, "get material", http.StatusOK, call(t, http.MethodGet, fmt.Sprintf("/materials/%d", id), nil, &detail))
	return detail
}

func TestLogin(t *testing.T) {
	if login(testEmail, "wrong") != "" {
		t.Error("login with a wrong password returned a token")
	}
	if login("nobody@racklog.test", testPassword) != "" {
		t.Error("login with an unknown email returned a token")
	}
	// Email addresses are not case sensitive.
	if login(strings.ToUpper(testEmail), testPassword) == "" {
		t.Error("login with the right password failed")
	}
}

func TestSessionRefreshAndLogout(t *testing.T) {
	rec := send(http.MethodPost, "/login", "", 0, map[string]string{"email": testEmail, "password": testPassword})
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly {
		t.Fatalf("login should set one HttpOnly cookie, got %+v", cookies)
	}

	refresh := func() int {
		req := httptest.NewRequest(http.MethodPost, "/api/refresh", nil)
		req.AddCookie(cookies[0])
		rec := httptest.NewRecorder()
		testRouter.ServeHTTP(rec, req)
		return rec.Code
	}
	wantStatus(t, "refresh with the session cookie", http.StatusOK, refresh())

	req := httptest.NewRequest(http.MethodPost, "/api/logout", nil)
	req.AddCookie(cookies[0])
	testRouter.ServeHTTP(httptest.NewRecorder(), req)
	wantStatus(t, "refresh after logout", http.StatusUnauthorized, refresh())
}

func TestEndpointsRequireLoginAndOrganization(t *testing.T) {
	wantStatus(t, "without token", http.StatusUnauthorized, send(http.MethodGet, "/material-types", "", testOrganization, nil).Code)
	wantStatus(t, "without organization header", http.StatusBadRequest, send(http.MethodGet, "/material-types", testToken, 0, nil).Code)
}

func TestOrganizationsAreIsolated(t *testing.T) {
	mt := createType(t, "Isolation type", 365)
	material := createMaterial(t, "ISOLATION-0001", mt.ID, "")

	strangerToken, strangerOrganization := mustRegister(uniqueEmail("stranger"), "Other organization")
	path := fmt.Sprintf("/materials/%d", material.ID)

	// Naming an organization you do not belong to is refused outright.
	wantStatus(t, "foreign organization header", http.StatusForbidden, send(http.MethodGet, path, strangerToken, testOrganization, nil).Code)
	// Within your own organization, other organizations' gear does not exist.
	wantStatus(t, "foreign material by id", http.StatusNotFound, send(http.MethodGet, path, strangerToken, strangerOrganization, nil).Code)
	wantStatus(t, "delete foreign material", http.StatusNotFound, send(http.MethodDelete, path, strangerToken, strangerOrganization, nil).Code)

	var found []models.MaterialSummary
	json.Unmarshal(send(http.MethodGet, "/materials?tag_id=ISOLATION-0001", strangerToken, strangerOrganization, nil).Body.Bytes(), &found)
	if len(found) != 0 {
		t.Errorf("search in another organization found foreign gear: %+v", found)
	}
	wantStatus(t, "material still exists for its owner", http.StatusOK, call(t, http.MethodGet, path, nil, nil))
}

// invite creates an invitation in the test organization and returns its token.
func invite(t *testing.T, role string) string {
	t.Helper()
	var invitation models.Invitation
	wantStatus(t, "create invitation", http.StatusCreated, call(t, http.MethodPost, "/invitations", map[string]string{"role": role}, &invitation))
	if invitation.Token == "" {
		t.Fatal("a new invitation should carry its token")
	}
	return invitation.Token
}

// joinAs registers a new user through an invitation with the given role.
func joinAs(t *testing.T, role string) (token string, userID int) {
	t.Helper()
	email := uniqueEmail(role)
	createdEmails = append(createdEmails, email)
	rec := send(http.MethodPost, "/register", "", 0, map[string]string{
		"email": email, "name": "Invited " + role, "password": testPassword, "invitation_token": invite(t, role),
	})
	wantStatus(t, "register with invitation", http.StatusCreated, rec.Code)
	token = tokenFrom(rec)

	var me struct {
		User models.User `json:"user"`
	}
	json.Unmarshal(send(http.MethodGet, "/me", token, 0, nil).Body.Bytes(), &me)
	return token, me.User.ID
}

func TestInvitations(t *testing.T) {
	token := invite(t, handlers.RoleInspector)

	rec := send(http.MethodGet, "/invitations/lookup?token="+token, "", 0, nil)
	wantStatus(t, "lookup", http.StatusOK, rec.Code)
	if !strings.Contains(rec.Body.String(), "Test organization") {
		t.Errorf("lookup should name the organization, got %s", rec.Body.String())
	}

	// An existing user accepts it and becomes a member with the invited role.
	guestToken, _ := mustRegister(uniqueEmail("guest"), "Guest organization")
	wantStatus(t, "accept", http.StatusOK, send(http.MethodPost, "/invitations/accept", guestToken, 0, map[string]string{"token": token}).Code)
	if role := organizationsOf(guestToken)["Test organization"].Role; role != handlers.RoleInspector {
		t.Errorf("want role inspector after accepting, got %q", role)
	}

	// An invitation works once.
	wantStatus(t, "accept twice", http.StatusNotFound, send(http.MethodPost, "/invitations/accept", guestToken, 0, map[string]string{"token": token}).Code)
	wantStatus(t, "lookup of a used invitation", http.StatusNotFound, send(http.MethodGet, "/invitations/lookup?token="+token, "", 0, nil).Code)
}

func TestRoles(t *testing.T) {
	mt := createType(t, "Roles type", 365)
	material := createMaterial(t, "ROLES-0001", mt.ID, "")
	materialPath := fmt.Sprintf("/materials/%d", material.ID)

	viewer, viewerID := joinAs(t, handlers.RoleViewer)
	inspector, _ := joinAs(t, handlers.RoleInspector)
	admin, adminID := joinAs(t, handlers.RoleAdmin)
	as := func(token, method, path string, body any) int {
		return send(method, path, token, testOrganization, body).Code
	}
	check := map[string]string{"result": "Passed"}
	newType := map[string]any{"name": "Type by role"}

	t.Run("viewer reads but does not write", func(t *testing.T) {
		wantStatus(t, "read", http.StatusOK, as(viewer, http.MethodGet, materialPath, nil))
		wantStatus(t, "add check", http.StatusForbidden, as(viewer, http.MethodPost, materialPath+"/checks", check))
		wantStatus(t, "list members", http.StatusForbidden, as(viewer, http.MethodGet, "/members", nil))
	})

	t.Run("inspector records checks but does not manage", func(t *testing.T) {
		wantStatus(t, "add check", http.StatusCreated, as(inspector, http.MethodPost, materialPath+"/checks", check))
		wantStatus(t, "create type", http.StatusForbidden, as(inspector, http.MethodPost, "/material-types", newType))
		wantStatus(t, "invite", http.StatusForbidden, as(inspector, http.MethodPost, "/invitations", map[string]string{"role": "viewer"}))

		// The check carries the inspector's name.
		if checks := getMaterial(t, material.ID).Checks; checks[0].CheckedByName != "Invited inspector" {
			t.Errorf("want the inspector's name on the newest check, got %q", checks[0].CheckedByName)
		}
	})

	t.Run("admin manages people but not owners", func(t *testing.T) {
		wantStatus(t, "create type", http.StatusOK, as(admin, http.MethodPost, "/material-types", newType))
		wantStatus(t, "promote viewer", http.StatusNoContent, as(admin, http.MethodPatch, fmt.Sprintf("/members/%d", viewerID), map[string]string{"role": "inspector"}))
		wantStatus(t, "make someone owner", http.StatusForbidden, as(admin, http.MethodPatch, fmt.Sprintf("/members/%d", viewerID), map[string]string{"role": "owner"}))
		wantStatus(t, "remove member", http.StatusNoContent, as(admin, http.MethodDelete, fmt.Sprintf("/members/%d", viewerID), nil))
		wantStatus(t, "removed member is locked out", http.StatusForbidden, as(viewer, http.MethodGet, materialPath, nil))
	})

	t.Run("the last owner cannot leave or be demoted", func(t *testing.T) {
		var me struct {
			User models.User `json:"user"`
		}
		json.Unmarshal(send(http.MethodGet, "/me", testToken, 0, nil).Body.Bytes(), &me)
		ownerPath := fmt.Sprintf("/members/%d", me.User.ID)

		wantStatus(t, "demote", http.StatusConflict, call(t, http.MethodPatch, ownerPath, map[string]string{"role": "admin"}, nil))
		wantStatus(t, "leave", http.StatusConflict, call(t, http.MethodDelete, ownerPath, nil, nil))

		// With a second owner, the first one may step down.
		wantStatus(t, "make admin an owner", http.StatusNoContent, call(t, http.MethodPatch, fmt.Sprintf("/members/%d", adminID), map[string]string{"role": "owner"}, nil))
		wantStatus(t, "demote with two owners", http.StatusNoContent, call(t, http.MethodPatch, ownerPath, map[string]string{"role": "admin"}, nil))
		wantStatus(t, "restore", http.StatusNoContent, as(admin, http.MethodPatch, ownerPath, map[string]string{"role": "owner"}))
	})

	t.Run("everyone may leave", func(t *testing.T) {
		var me struct {
			User models.User `json:"user"`
		}
		json.Unmarshal(send(http.MethodGet, "/me", inspector, 0, nil).Body.Bytes(), &me)
		wantStatus(t, "leave", http.StatusNoContent, as(inspector, http.MethodDelete, fmt.Sprintf("/members/%d", me.User.ID), nil))
	})
}

func TestRegistrationCanBeDisabled(t *testing.T) {
	// Not the first user of the installation, who is its administrator.
	normalToken, _ := mustRegister(uniqueEmail("normal"), "Normal organization")
	// Creating organizations is a setting of its own now.
	keepSettings(t)
	setCreation(t, models.OrganizationCreationPermitted)
	testDB.Exec(`UPDATE users SET can_create_organizations = FALSE WHERE id = $1`, meOf(t, normalToken).User.ID)

	os.Setenv("ALLOW_REGISTRATION", "false")
	handlers.LoadConfig()
	defer func() {
		os.Setenv("ALLOW_REGISTRATION", "true")
		handlers.LoadConfig()
	}()

	open := map[string]string{"email": uniqueEmail("closed"), "name": "Nobody", "password": testPassword, "organization_name": "Closed"}
	wantStatus(t, "register without invitation", http.StatusForbidden, send(http.MethodPost, "/register", "", 0, open).Code)
	wantStatus(t, "create organization as a normal user", http.StatusForbidden, send(http.MethodPost, "/organizations", normalToken, 0, map[string]string{"name": "Second"}).Code)

	// Invitations keep working.
	email := uniqueEmail("invited-closed")
	createdEmails = append(createdEmails, email)
	invited := map[string]string{"email": email, "name": "Invited", "password": testPassword, "invitation_token": invite(t, handlers.RoleViewer)}
	wantStatus(t, "register with invitation", http.StatusCreated, send(http.MethodPost, "/register", "", 0, invited).Code)
}

func TestDuplicateEmailIsRejected(t *testing.T) {
	again := map[string]string{"email": testEmail, "name": "Twin", "password": testPassword, "organization_name": "Twin organization"}
	wantStatus(t, "register an existing email", http.StatusConflict, send(http.MethodPost, "/register", "", 0, again).Code)
}

func TestMaterialLifecycle(t *testing.T) {
	mt := createType(t, "Lifecycle type", 365)
	created := createMaterial(t, "LIFECYCLE-0001", mt.ID, "2025-01-10")
	if len(created.Checks) != 1 {
		t.Fatalf("a new material should have 1 check, got %d", len(created.Checks))
	}
	path := fmt.Sprintf("/materials/%d", created.ID)

	t.Run("detail reports last check and overdue", func(t *testing.T) {
		detail := getMaterial(t, created.ID)
		if detail.LastCheckDate == nil || detail.LastCheckDate.Format("2006-01-02") != "2025-01-10" {
			t.Errorf("last_check_date: want 2025-01-10, got %v", detail.LastCheckDate)
		}
		if !detail.IsOverdue {
			t.Error("a check from 2025 with a 365 day interval should be overdue")
		}
	})

	t.Run("search finds it as overdue", func(t *testing.T) {
		var found []models.MaterialSummary
		wantStatus(t, "search", http.StatusOK, call(t, http.MethodGet, "/materials?overdue=true&tag_id=lifecycle-0001", nil, &found))
		if len(found) != 1 || !found[0].IsOverdue {
			t.Errorf("want exactly the overdue material, got %+v", found)
		}
	})

	t.Run("editing without a tag change adds no check", func(t *testing.T) {
		update := map[string]any{"alt_name": "Renamed", "material_type_id": mt.ID}
		wantStatus(t, "update", http.StatusOK, call(t, http.MethodPut, path, update, nil))
		if detail := getMaterial(t, created.ID); len(detail.Checks) != 1 || detail.AltName != "Renamed" {
			t.Errorf("want 1 check and the new name, got %d checks and %q", len(detail.Checks), detail.AltName)
		}
	})

	t.Run("swapping the tag records a passed check", func(t *testing.T) {
		update := map[string]any{"tag_id": "LIFECYCLE-0002", "alt_name": "Renamed", "material_type_id": mt.ID}
		wantStatus(t, "update", http.StatusOK, call(t, http.MethodPut, path, update, nil))
		detail := getMaterial(t, created.ID)
		if len(detail.Checks) != 2 || detail.TagID != "LIFECYCLE-0002" {
			t.Errorf("want 2 checks and the new tag, got %d checks and %q", len(detail.Checks), detail.TagID)
		}
		if detail.IsOverdue {
			t.Error("a material checked today should not be overdue")
		}
	})

	t.Run("the uuid is generated and survives a tag swap", func(t *testing.T) {
		detail := getMaterial(t, created.ID)
		if len(created.UUID) != 36 || detail.UUID != created.UUID {
			t.Errorf("want the uuid %q to stay, got %q", created.UUID, detail.UUID)
		}
	})

	t.Run("removing the tag keeps the material and adds no check", func(t *testing.T) {
		update := map[string]any{"tag_id": "", "alt_name": "Renamed", "material_type_id": mt.ID}
		wantStatus(t, "update", http.StatusOK, call(t, http.MethodPut, path, update, nil))
		detail := getMaterial(t, created.ID)
		if len(detail.Checks) != 2 || detail.TagID != "" || detail.UUID != created.UUID {
			t.Errorf("want 2 checks, no tag and the same uuid, got %d checks, tag %q, uuid %q", len(detail.Checks), detail.TagID, detail.UUID)
		}
	})

	t.Run("a discarded check deactivates", func(t *testing.T) {
		wantStatus(t, "add check", http.StatusCreated, call(t, http.MethodPost, path+"/checks", map[string]any{"result": "Discarded"}, nil))
		if detail := getMaterial(t, created.ID); detail.Active {
			t.Error("the material should be inactive after a discarded check")
		}
	})

	t.Run("reactivating and deleting", func(t *testing.T) {
		var detail models.MaterialDetail
		wantStatus(t, "reactivate", http.StatusOK, call(t, http.MethodPatch, path+"/active", map[string]any{"active": true}, &detail))
		if !detail.Active {
			t.Error("the material should be active again")
		}
		wantStatus(t, "delete", http.StatusOK, call(t, http.MethodDelete, path, nil, nil))
		wantStatus(t, "get after delete", http.StatusNotFound, call(t, http.MethodGet, path, nil, nil))
	})
}

func TestRepeatedCheckIsStoredOnce(t *testing.T) {
	mt := createType(t, "Offline type", 365)
	created := createMaterial(t, "OFFLINE-0001", mt.ID, "2025-01-10")
	path := fmt.Sprintf("/materials/%d/checks", created.ID)
	check := map[string]any{"result": "Passed", "date": "2025-06-01T09:30:00Z", "client_id": "7b0d5c1e-3a52-4c8e-9f0a-2d6c1b7e4a10"}

	var first, second struct {
		ID int `json:"id"`
	}
	wantStatus(t, "first attempt", http.StatusCreated, call(t, http.MethodPost, path, check, &first))
	wantStatus(t, "same check again", http.StatusOK, call(t, http.MethodPost, path, check, &second))
	if first.ID == 0 || first.ID != second.ID {
		t.Errorf("both attempts should name the same check, got %d and %d", first.ID, second.ID)
	}
	if detail := getMaterial(t, created.ID); len(detail.Checks) != 2 {
		t.Errorf("want the initial check plus one, got %d checks", len(detail.Checks))
	}

	bad := map[string]any{"result": "Passed", "client_id": "not-a-uuid"}
	wantStatus(t, "malformed client_id", http.StatusBadRequest, call(t, http.MethodPost, path, bad, nil))
}

func TestDuplicateTagIsRejected(t *testing.T) {
	mt := createType(t, "Duplicate type", 365)
	createMaterial(t, "DUPLICATE-0001", mt.ID, "")

	code := call(t, http.MethodPost, "/materials", map[string]any{"tag_id": "DUPLICATE-0001", "material_type_id": mt.ID}, nil)
	if code < 400 {
		t.Fatalf("creating a second material with the same tag should fail, got status %d", code)
	}
}

func TestSetMaterialTag(t *testing.T) {
	mt := createType(t, "Retag type", 365)
	created := createMaterial(t, "RETAG-OLD-0001", mt.ID, "2025-01-10")
	other := createMaterial(t, "RETAG-TAKEN-0001", mt.ID, "2025-01-10")
	path := fmt.Sprintf("/materials/%d/tag", created.ID)

	var swapped models.MaterialDetail
	wantStatus(t, "new tag", http.StatusOK, call(t, http.MethodPatch, path, map[string]any{"tag_id": " RETAG-NEW-0001 "}, &swapped))
	if swapped.TagID != "RETAG-NEW-0001" || len(swapped.Checks) != 2 {
		t.Errorf("want the new tag and one more inspection, got tag %q and %d checks", swapped.TagID, len(swapped.Checks))
	}

	// The same tag again changes nothing and records nothing.
	wantStatus(t, "same tag", http.StatusOK, call(t, http.MethodPatch, path, map[string]any{"tag_id": "RETAG-NEW-0001"}, nil))
	if detail := getMaterial(t, created.ID); len(detail.Checks) != 2 {
		t.Errorf("the same tag again should record no inspection, got %d checks", len(detail.Checks))
	}

	wantStatus(t, "tag of other gear", http.StatusConflict, call(t, http.MethodPatch, path, map[string]any{"tag_id": other.TagID}, nil))
	wantStatus(t, "too short", http.StatusBadRequest, call(t, http.MethodPatch, path, map[string]any{"tag_id": "ABC"}, nil))
	wantStatus(t, "empty", http.StatusBadRequest, call(t, http.MethodPatch, path, map[string]any{"tag_id": ""}, nil))
	wantStatus(t, "unknown material", http.StatusNotFound, call(t, http.MethodPatch, "/materials/99999999/tag", map[string]any{"tag_id": "RETAG-NONE-0001"}, nil))
	if detail := getMaterial(t, created.ID); detail.TagID != "RETAG-NEW-0001" {
		t.Errorf("a refused swap should leave the tag alone, got %q", detail.TagID)
	}
}

func TestScanCheck(t *testing.T) {
	mt := createType(t, "Scan type", 365)
	single := createMaterial(t, "SCAN-SINGLE-0001", mt.ID, "2025-01-10")
	first := createMaterial(t, "SCAN-GROUP-0001", mt.ID, "2025-01-10")
	second := createMaterial(t, "SCAN-GROUP-0002", mt.ID, "2025-01-10")

	type answer struct {
		Status   string                 `json:"status"`
		Material *models.MaterialDetail `json:"material"`
		CheckID  int                    `json:"check_id"`
	}
	scan := func(tag, result, clientID string) answer {
		t.Helper()
		var res answer
		body := map[string]any{"tag_id": tag, "result": result, "date": "2025-06-01T09:30:00Z", "client_id": clientID}
		wantStatus(t, "scan "+tag, http.StatusOK, call(t, http.MethodPost, "/scans", body, &res))
		return res
	}
	checks := func(id int) int { return len(getMaterial(t, id).Checks) }

	// One request finds the gear and records the inspection; the tag is
	// matched without regard to case, like the search.
	passed := scan("scan-single-0001", "Passed", "11111111-1111-4111-8111-111111111111")
	if passed.Status != "recorded" || passed.Material == nil || passed.Material.ID != single.ID || passed.CheckID == 0 {
		t.Fatalf("want the inspection recorded for the scanned gear, got %+v", passed)
	}
	if n := checks(single.ID); n != 2 {
		t.Errorf("want the initial check plus one, got %d", n)
	}

	// The same scan again names the same inspection and stores nothing.
	again := scan("SCAN-SINGLE-0001", "Passed", "11111111-1111-4111-8111-111111111111")
	if again.CheckID != passed.CheckID || checks(single.ID) != 2 {
		t.Errorf("a repeated scan should name check %d and store nothing, got %d and %d checks", passed.CheckID, again.CheckID, checks(single.ID))
	}

	if res := scan("SCAN-NOBODY-0001", "Passed", "22222222-2222-4222-8222-222222222222"); res.Status != "missing" {
		t.Errorf("want missing for an unknown tag, got %q", res.Status)
	}

	// Gear with active group mates is left to the client's question.
	var group struct {
		ID int `json:"id"`
	}
	wantStatus(t, "create group", http.StatusCreated, call(t, http.MethodPost, "/material-groups", map[string]any{"name": "Scan group"}, &group))
	for _, m := range []models.MaterialDetail{first, second} {
		wantStatus(t, "add to group", http.StatusCreated,
			call(t, http.MethodPost, fmt.Sprintf("/materials/%d/groups", m.ID), map[string]any{"group_id": group.ID}, nil))
	}
	grouped := scan("SCAN-GROUP-0001", "Passed", "33333333-3333-4333-8333-333333333333")
	if grouped.Status != "group" || grouped.Material == nil || len(grouped.Material.LinkedMaterials) != 1 || checks(first.ID) != 1 {
		t.Errorf("want the group handed back and nothing recorded, got %+v with %d checks", grouped, checks(first.ID))
	}

	// Discarding deactivates the gear; scanned again it is reported inactive.
	discarded := scan("SCAN-SINGLE-0001", "Discarded", "44444444-4444-4444-8444-444444444444")
	if discarded.Status != "recorded" || getMaterial(t, single.ID).Active {
		t.Errorf("want the gear discarded and inactive, got %q", discarded.Status)
	}
	if res := scan("SCAN-SINGLE-0001", "Passed", "55555555-5555-4555-8555-555555555555"); res.Status != "inactive" || checks(single.ID) != 3 {
		t.Errorf("want inactive and nothing recorded, got %q with %d checks", res.Status, checks(single.ID))
	}

	bad := map[string]any{"tag_id": "SCAN-SINGLE-0001", "result": "Passed"}
	wantStatus(t, "no client_id", http.StatusBadRequest, call(t, http.MethodPost, "/scans", bad, nil))
}

func TestMaterialsWithoutTag(t *testing.T) {
	mt := createType(t, "Tagless type", 365)
	var first, second models.MaterialDetail
	body := map[string]any{"alt_name": "No tag", "material_type_id": mt.ID}
	wantStatus(t, "create first", http.StatusCreated, call(t, http.MethodPost, "/materials", body, &first))
	wantStatus(t, "create second", http.StatusCreated, call(t, http.MethodPost, "/materials", body, &second))
	if first.TagID != "" || second.TagID != "" || first.UUID == "" || first.UUID == second.UUID {
		t.Errorf("want two tagless materials with their own uuid, got %+v and %+v", first.MaterialSummary, second.MaterialSummary)
	}

	var result map[string]any
	bulk := map[string]any{"uuids": []string{first.UUID, second.UUID}, "info": "bulk"}
	wantStatus(t, "bulk update", http.StatusOK, call(t, http.MethodPost, "/materials/bulk-update", bulk, &result))
	if result["updated_count"] != float64(2) {
		t.Errorf("want 2 updated materials, got %v", result["updated_count"])
	}
}

func TestSearchIgnoresCaseSeparatorsAndWordOrder(t *testing.T) {
	mt := createType(t, "Search type", 365)
	create := func(tagID, name string) int {
		t.Helper()
		var created models.MaterialDetail
		body := map[string]any{"tag_id": tagID, "alt_name": name, "material_type_id": mt.ID}
		wantStatus(t, "create "+name, http.StatusCreated, call(t, http.MethodPost, "/materials", body, &created))
		return created.ID
	}
	rope := create("SRCH-04:A2:3B", "Kletterseil 12 rot")
	sling := create("SRCH-99_ZZ", "Bandschlinge 120cm")

	tests := []struct {
		q    string
		want []int
	}{
		{"kletterseil12", []int{rope}},
		{"KLETTER SEIL", []int{rope}},
		{"rot 12 seil", []int{rope}},
		{"srch04a23b", []int{rope}},
		{"srch 04-a2", []int{rope}},
		{"SRCH99ZZ", []int{sling}},
		{"band-schlinge", []int{sling}},
		{"srch 12", []int{sling, rope}},
		{"srch", []int{sling, rope}},
		{"seil blau", []int{}},
		{"100%", []int{}},
	}
	for _, tt := range tests {
		var found []models.MaterialSummary
		path := "/materials?material_type_id=" + strconv.Itoa(mt.ID) + "&q=" + url.QueryEscape(tt.q)
		wantStatus(t, "search "+tt.q, http.StatusOK, call(t, http.MethodGet, path, nil, &found))
		got := make([]int, 0, len(found))
		for _, m := range found {
			got = append(got, m.ID)
		}
		if !slices.Equal(got, tt.want) {
			t.Errorf("search %q: want gear %v, got %v", tt.q, tt.want, got)
		}
	}
}

func TestStatisticsIncludeTheEndDay(t *testing.T) {
	mt := createType(t, "Statistics type", 365)
	createMaterial(t, "STATISTICS-0001", mt.ID, "") // checked now

	today := time.Now().UTC().Format("2006-01-02")
	var stats struct {
		Summary []struct {
			MaterialType string `json:"material_type"`
			PassedCount  int    `json:"passed_count"`
		} `json:"summary"`
	}
	wantStatus(t, "statistics", http.StatusOK,
		call(t, http.MethodGet, "/statistics?start_date="+today+"&end_date="+today, nil, &stats))

	for _, row := range stats.Summary {
		if row.MaterialType == "Statistics type" && row.PassedCount == 1 {
			return
		}
	}
	t.Errorf("today's check is missing from a range that ends today: %+v", stats.Summary)
}

func TestGroupsDissolveBelowTwoMembers(t *testing.T) {
	mt := createType(t, "Group type", 365)
	first := createMaterial(t, "GROUP-0001", mt.ID, "")
	second := createMaterial(t, "GROUP-0002", mt.ID, "")

	var group models.MaterialGroup
	wantStatus(t, "create group", http.StatusCreated, call(t, http.MethodPost, "/material-groups", map[string]any{"name": "Test group"}, &group))
	for _, m := range []models.MaterialDetail{first, second} {
		wantStatus(t, "add to group", http.StatusCreated,
			call(t, http.MethodPost, fmt.Sprintf("/materials/%d/groups", m.ID), map[string]any{"group_id": group.ID}, nil))
	}

	if linked := getMaterial(t, first.ID).LinkedMaterials; len(linked) != 1 || linked[0].ID != second.ID {
		t.Fatalf("the first material should be linked to the second, got %+v", linked)
	}

	wantStatus(t, "remove from group", http.StatusOK,
		call(t, http.MethodDelete, fmt.Sprintf("/materials/%d/groups/%d", second.ID, group.ID), nil, nil))
	if linked := getMaterial(t, first.ID).LinkedMaterials; len(linked) != 0 {
		t.Errorf("a group with one member left should dissolve, still linked: %+v", linked)
	}
}

func TestMaterialTypeFromCatalog(t *testing.T) {
	var entries []catalog.Entry
	wantStatus(t, "list catalog", http.StatusOK, call(t, http.MethodGet, "/catalog", nil, &entries))
	if len(entries) == 0 {
		t.Fatal("the catalog is empty")
	}
	entry := entries[0]

	body := map[string]any{
		"name":           "Catalog type " + uniqueEmail("x"),
		"manufacturer":   entry.Manufacturer,
		"model":          entry.Model,
		"category":       entry.Category,
		"standards":      strings.Join(entry.Standards, ", "),
		"lifespan_years": 10,
		"strength_kn":    22.5,
		"catalog_key":    entry.Key,
	}
	var created models.MaterialType
	wantStatus(t, "create from catalog", http.StatusOK, call(t, http.MethodPost, "/material-types", body, &created))
	if created.CatalogKey != entry.Key || created.Manufacturer != entry.Manufacturer ||
		created.LifespanYears == nil || *created.LifespanYears != 10 ||
		created.StrengthKN == nil || *created.StrengthKN != 22.5 {
		t.Errorf("product data was not stored: %+v", created)
	}

	// The organization may change its copy.
	body["lifespan_years"] = 8
	wantStatus(t, "update", http.StatusOK, call(t, http.MethodPut, "/material-types/"+strconv.Itoa(created.ID), body, nil))
	var types []models.MaterialType
	wantStatus(t, "list types", http.StatusOK, call(t, http.MethodGet, "/material-types", nil, &types))
	found := false
	for _, mt := range types {
		if mt.ID == created.ID {
			found = true
			if mt.LifespanYears == nil || *mt.LifespanYears != 8 {
				t.Errorf("update was not stored: %+v", mt)
			}
		}
	}
	if !found {
		t.Error("created type is missing from the list")
	}

	body["name"] = "Unknown key " + uniqueEmail("x")
	body["catalog_key"] = "no-such-product"
	wantStatus(t, "unknown catalog key", http.StatusBadRequest, call(t, http.MethodPost, "/material-types", body, nil))
	body["catalog_key"] = ""
	body["category"] = "spaceship"
	wantStatus(t, "unknown category", http.StatusBadRequest, call(t, http.MethodPost, "/material-types", body, nil))
}

// callAs is call for another user and organization.
func callAs(t *testing.T, token string, organization int, method, path string, body, out any) int {
	t.Helper()
	rec := send(method, path, token, organization, body)
	if out != nil && rec.Code < 300 {
		if err := json.Unmarshal(rec.Body.Bytes(), out); err != nil {
			t.Fatalf("%s %s: decode response %q: %v", method, path, rec.Body.String(), err)
		}
	}
	return rec.Code
}

// sendWithCookie performs a request that carries a refresh cookie.
func sendWithCookie(method, path, token string, cookie *http.Cookie, body any) *httptest.ResponseRecorder {
	var payload bytes.Buffer
	if body != nil {
		json.NewEncoder(&payload).Encode(body)
	}
	req := httptest.NewRequest(method, "/api"+path, &payload)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if cookie != nil {
		req.AddCookie(cookie)
	}
	rec := httptest.NewRecorder()
	testRouter.ServeHTTP(rec, req)
	return rec
}

// loginSession signs in and returns the access token and the refresh cookie.
func loginSession(t *testing.T, email, password string) (string, *http.Cookie) {
	t.Helper()
	rec := send(http.MethodPost, "/login", "", 0, map[string]string{"email": email, "password": password})
	wantStatus(t, "login", http.StatusOK, rec.Code)
	return tokenFrom(rec), rec.Result().Cookies()[0]
}

// joinOrganization registers a new user through an invitation into the given
// organization, created by one of its admins.
func joinOrganization(t *testing.T, adminToken string, organization int, role string) string {
	t.Helper()
	var invitation models.Invitation
	wantStatus(t, "create invitation", http.StatusCreated,
		callAs(t, adminToken, organization, http.MethodPost, "/invitations", map[string]string{"role": role}, &invitation))
	email := uniqueEmail(role)
	createdEmails = append(createdEmails, email)
	rec := send(http.MethodPost, "/register", "", 0, map[string]string{
		"email": email, "name": "Joined " + role, "password": testPassword, "invitation_token": invitation.Token,
	})
	wantStatus(t, "register with invitation", http.StatusCreated, rec.Code)
	return tokenFrom(rec)
}

// statsFixture builds an organization with a known set of gear:
//
//	OVERDUE   interval 365, checked 2020         -> active, overdue
//	DUESOON   interval 365, checked 350 days ago -> active, due in 15 days
//	FRESH     interval 365, checked now, twice   -> active
//	NOINTVL   no interval, checked 2020          -> active, never due
//	RETIRED   interval 365, checked 2020, off    -> inactive, not overdue
//
// plus one viewer, so it has 2 members and 2 checks in the last 30 days.
func statsFixture(t *testing.T) (ownerToken string, organization int, viewerToken string) {
	t.Helper()
	ownerToken, organization = mustRegister(uniqueEmail("stats"), "Stats organization")
	as := func(method, path string, body, out any) int {
		return callAs(t, ownerToken, organization, method, path, body, out)
	}

	var yearly, untimed models.MaterialType
	wantStatus(t, "create type", http.StatusOK, as(http.MethodPost, "/material-types", map[string]any{"name": "Yearly", "check_interval_days": 365}, &yearly))
	wantStatus(t, "create type", http.StatusOK, as(http.MethodPost, "/material-types", map[string]any{"name": "Untimed"}, &untimed))

	ids := map[string]int{}
	for _, g := range []struct {
		tagID, date string
		typeID      int
	}{
		{"STATS-OVERDUE", "2020-01-01", yearly.ID},
		{"STATS-DUESOON", time.Now().AddDate(0, 0, -350).Format("2006-01-02"), yearly.ID},
		{"STATS-FRESH", "", yearly.ID},
		{"STATS-NOINTVL", "2020-01-01", untimed.ID},
		{"STATS-RETIRED", "2020-01-01", yearly.ID},
	} {
		var created models.MaterialDetail
		wantStatus(t, "create material", http.StatusCreated, as(http.MethodPost, "/materials", map[string]any{
			"tag_id": g.tagID, "material_type_id": g.typeID, "initial_check_date": g.date,
		}, &created))
		ids[g.tagID] = created.ID
	}
	wantStatus(t, "second check", http.StatusCreated,
		as(http.MethodPost, fmt.Sprintf("/materials/%d/checks", ids["STATS-FRESH"]), map[string]string{"result": "Passed"}, nil))
	wantStatus(t, "deactivate", http.StatusOK,
		as(http.MethodPatch, fmt.Sprintf("/materials/%d/active", ids["STATS-RETIRED"]), map[string]any{"active": false}, nil))

	viewerToken = joinOrganization(t, ownerToken, organization, handlers.RoleViewer)
	return ownerToken, organization, viewerToken
}

func TestOrganizationStats(t *testing.T) {
	owner, organization, viewer := statsFixture(t)
	want := models.OrgStats{Active: 4, Inactive: 1, Overdue: 1, DueSoon: 1, Checks30d: 2, Members: 2}

	t.Run("organization dashboard", func(t *testing.T) {
		var detail models.OrganizationDetail
		wantStatus(t, "get organization", http.StatusOK, callAs(t, viewer, organization, http.MethodGet, "/organization", nil, &detail))
		if detail.Stats != want {
			t.Errorf("stats: want %+v, got %+v", want, detail.Stats)
		}
		if detail.ID != organization || detail.Name != "Stats organization" || detail.Role != handlers.RoleViewer || detail.CreatedAt.IsZero() {
			t.Errorf("unexpected organization: %+v", detail)
		}
		// Six checks in all: five initial ones and the second one, newest first.
		if len(detail.RecentChecks) != 6 {
			t.Fatalf("want 6 recent checks, got %+v", detail.RecentChecks)
		}
		newest := detail.RecentChecks[0]
		if newest.TagID != "STATS-FRESH" || newest.MaterialName != "STATS-FRESH" || newest.CheckedByName != "Test User" {
			t.Errorf("unexpected newest check: %+v", newest)
		}
		for i := 1; i < len(detail.RecentChecks); i++ {
			if detail.RecentChecks[i].Date.After(detail.RecentChecks[i-1].Date) {
				t.Errorf("recent checks are not sorted newest first: %+v", detail.RecentChecks)
			}
		}
	})

	t.Run("overview of all organizations", func(t *testing.T) {
		var overview struct {
			Organizations []models.OrganizationOverview `json:"organizations"`
		}
		// The viewer has no organization of their own.
		wantStatus(t, "overview", http.StatusOK, callAs(t, viewer, 0, http.MethodGet, "/me/overview", nil, &overview))
		if len(overview.Organizations) != 1 {
			t.Fatalf("the viewer should see exactly one organization, got %+v", overview.Organizations)
		}
		if o := overview.Organizations[0]; o.ID != organization || o.Role != handlers.RoleViewer || o.Stats != want {
			t.Errorf("unexpected overview entry: %+v", o)
		}

		// A second organization of the owner, empty, and one of a stranger.
		var second models.UserOrganization
		wantStatus(t, "create organization", http.StatusCreated,
			callAs(t, owner, 0, http.MethodPost, "/organizations", map[string]string{"name": "Another stats organization"}, &second))
		mustRegister(uniqueEmail("stranger"), "Stranger organization")

		wantStatus(t, "overview", http.StatusOK, callAs(t, owner, 0, http.MethodGet, "/me/overview", nil, &overview))
		if len(overview.Organizations) != 2 {
			t.Fatalf("the owner should see exactly their two organizations, got %+v", overview.Organizations)
		}
		// Ordered by name.
		empty, full := overview.Organizations[0], overview.Organizations[1]
		if empty.ID != second.ID || empty.Stats != (models.OrgStats{Members: 1}) {
			t.Errorf("unexpected empty organization: %+v", empty)
		}
		if full.ID != organization || full.Role != handlers.RoleOwner || full.Stats != want {
			t.Errorf("unexpected organization: %+v", full)
		}
	})

	t.Run("due_within_days filter", func(t *testing.T) {
		var found []models.MaterialSummary
		wantStatus(t, "search", http.StatusOK, callAs(t, owner, organization, http.MethodGet, "/materials?due_within_days=30", nil, &found))
		if len(found) != 1 || found[0].TagID != "STATS-DUESOON" {
			t.Errorf("want only the gear due soon, got %+v", found)
		}
		wantStatus(t, "search", http.StatusOK, callAs(t, owner, organization, http.MethodGet, "/materials?due_within_days=365", nil, &found))
		if len(found) != 2 {
			t.Errorf("within a year the fresh gear is due too, got %+v", found)
		}
		wantStatus(t, "search", http.StatusOK, callAs(t, owner, organization, http.MethodGet, "/materials?due_within_days=10", nil, &found))
		if len(found) != 0 {
			t.Errorf("nothing is due within 10 days, got %+v", found)
		}
		for _, bad := range []string{"0", "366", "soon"} {
			wantStatus(t, "due_within_days="+bad, http.StatusBadRequest,
				callAs(t, owner, organization, http.MethodGet, "/materials?due_within_days="+bad, nil, nil))
		}
	})

	t.Run("overdue filter counts like the stats", func(t *testing.T) {
		var found []models.MaterialSummary
		wantStatus(t, "search", http.StatusOK, callAs(t, owner, organization, http.MethodGet, "/materials?overdue=true", nil, &found))
		if len(found) != 1 || found[0].TagID != "STATS-OVERDUE" || !found[0].IsOverdue {
			t.Errorf("want only the overdue gear, not the retired one, got %+v", found)
		}
	})
}

func TestOrganizationColor(t *testing.T) {
	token, _ := mustRegister(uniqueEmail("color"), "Color organization")

	for _, bad := range []string{"red", "#12345", "#1234567", "#abc", "123456", "#gggggg"} {
		wantStatus(t, "create with color "+bad, http.StatusBadRequest,
			send(http.MethodPost, "/organizations", token, 0, map[string]string{"name": "Bad color", "color": bad}).Code)
	}

	var created models.UserOrganization
	wantStatus(t, "create with color", http.StatusCreated,
		callAs(t, token, 0, http.MethodPost, "/organizations", map[string]string{"name": "Colored", "color": "#A1b2C3"}, &created))
	if created.Color != "#a1b2c3" || created.Role != handlers.RoleOwner {
		t.Errorf("want the color stored in lower case, got %+v", created)
	}
	if got := organizationsOf(token)["Colored"].Color; got != "#a1b2c3" {
		t.Errorf("/me should carry the color, got %q", got)
	}
	if got := organizationsOf(token)["Color organization"].Color; got != "" {
		t.Errorf("an organization without a color should have an empty one, got %q", got)
	}

	var updated models.Organization
	wantStatus(t, "bad color", http.StatusBadRequest,
		callAs(t, token, created.ID, http.MethodPatch, "/organization", map[string]string{"name": "Colored", "color": "#abc"}, nil))
	wantStatus(t, "rename only", http.StatusOK,
		callAs(t, token, created.ID, http.MethodPatch, "/organization", map[string]string{"name": "Recolored"}, &updated))
	if updated.Name != "Recolored" || updated.Color != "#a1b2c3" {
		t.Errorf("a rename should keep the color, got %+v", updated)
	}
	wantStatus(t, "new color", http.StatusOK,
		callAs(t, token, created.ID, http.MethodPatch, "/organization", map[string]string{"name": "Recolored", "color": "#0F766E"}, &updated))
	if updated.Color != "#0f766e" {
		t.Errorf("want the new color, got %+v", updated)
	}
	wantStatus(t, "reset color", http.StatusOK,
		callAs(t, token, created.ID, http.MethodPatch, "/organization", map[string]string{"name": "Recolored", "color": ""}, &updated))
	if updated.Color != "" {
		t.Errorf("an empty color should reset it, got %+v", updated)
	}
}

func TestProfileAndPassword(t *testing.T) {
	email := uniqueEmail("account")
	mustRegister(email, "Account organization")
	token, current := loginSession(t, email, testPassword)
	_, other := loginSession(t, email, testPassword)

	t.Run("rename", func(t *testing.T) {
		var user models.User
		wantStatus(t, "too short", http.StatusBadRequest, callAs(t, token, 0, http.MethodPatch, "/me", map[string]string{"name": "X"}, nil))
		wantStatus(t, "rename", http.StatusOK, callAs(t, token, 0, http.MethodPatch, "/me", map[string]string{"name": "  Renamed User "}, &user))
		if user.Name != "Renamed User" || user.Email != email {
			t.Errorf("unexpected user after rename: %+v", user)
		}
		var me struct {
			User models.User `json:"user"`
		}
		json.Unmarshal(send(http.MethodGet, "/me", token, 0, nil).Body.Bytes(), &me)
		if me.User.Name != "Renamed User" {
			t.Errorf("/me should show the new name, got %q", me.User.Name)
		}
	})

	t.Run("password", func(t *testing.T) {
		const newPassword = "another-test-password"
		change := func(currentPassword, next string) int {
			return sendWithCookie(http.MethodPost, "/me/password", token, current,
				map[string]string{"current_password": currentPassword, "new_password": next}).Code
		}
		wantStatus(t, "wrong current password", http.StatusForbidden, change("wrong-password", newPassword))
		wantStatus(t, "too short", http.StatusBadRequest, change(testPassword, "short"))
		wantStatus(t, "change", http.StatusNoContent, change(testPassword, newPassword))

		if login(email, testPassword) != "" {
			t.Error("the old password still works")
		}
		if login(email, newPassword) == "" {
			t.Error("the new password does not work")
		}
		wantStatus(t, "refresh the other session", http.StatusUnauthorized, sendWithCookie(http.MethodPost, "/refresh", "", other, nil).Code)
		wantStatus(t, "refresh the current session", http.StatusOK, sendWithCookie(http.MethodPost, "/refresh", "", current, nil).Code)
	})
}

func TestDeleteOrganization(t *testing.T) {
	owner, organization := mustRegister(uniqueEmail("doomed"), "Doomed organization")
	as := func(token, method, path string, body, out any) int {
		return callAs(t, token, organization, method, path, body, out)
	}

	// Something in every table that belongs to an organization.
	var mt models.MaterialType
	wantStatus(t, "create type", http.StatusOK, as(owner, http.MethodPost, "/material-types", map[string]any{"name": "Doomed type", "check_interval_days": 365}, &mt))
	var group models.MaterialGroup
	wantStatus(t, "create group", http.StatusCreated, as(owner, http.MethodPost, "/material-groups", map[string]any{"name": "Doomed group"}, &group))
	for _, tagID := range []string{"DOOMED-0001", "DOOMED-0002"} {
		var m models.MaterialDetail
		wantStatus(t, "create material", http.StatusCreated, as(owner, http.MethodPost, "/materials", map[string]any{"tag_id": tagID, "material_type_id": mt.ID}, &m))
		wantStatus(t, "add to group", http.StatusCreated, as(owner, http.MethodPost, fmt.Sprintf("/materials/%d/groups", m.ID), map[string]any{"group_id": group.ID}, nil))
	}
	admin := joinOrganization(t, owner, organization, handlers.RoleAdmin)
	wantStatus(t, "open invitation", http.StatusCreated, as(owner, http.MethodPost, "/invitations", map[string]string{"role": "viewer"}, nil))

	var before []models.MaterialSummary
	wantStatus(t, "materials of the test organization", http.StatusOK, call(t, http.MethodGet, "/materials?limit=10000", nil, &before))

	wantStatus(t, "admin deletes", http.StatusForbidden, as(admin, http.MethodDelete, "/organization", map[string]string{"confirm_name": "Doomed organization"}, nil))
	wantStatus(t, "wrong name", http.StatusBadRequest, as(owner, http.MethodDelete, "/organization", map[string]string{"confirm_name": "doomed organization"}, nil))
	wantStatus(t, "no name", http.StatusBadRequest, as(owner, http.MethodDelete, "/organization", map[string]string{}, nil))
	wantStatus(t, "delete", http.StatusNoContent, as(owner, http.MethodDelete, "/organization", map[string]string{"confirm_name": "Doomed organization"}, nil))

	wantStatus(t, "deleted organization", http.StatusForbidden, as(owner, http.MethodGet, "/organization", nil, nil))
	if _, ok := organizationsOf(admin)["Doomed organization"]; ok {
		t.Error("the admin is still a member of the deleted organization")
	}
	for _, table := range []string{"material_group_members", "material_groups", "checks", "material", "material_type", "invitations", "memberships", "organizations"} {
		column := "organization_id"
		if table == "organizations" {
			column = "id"
		}
		var n int
		if err := testDB.QueryRow("SELECT COUNT(*) FROM "+table+" WHERE "+column+" = $1", organization).Scan(&n); err != nil {
			t.Fatalf("count %s: %v", table, err)
		}
		if n != 0 {
			t.Errorf("%d rows left in %s", n, table)
		}
	}

	var after []models.MaterialSummary
	wantStatus(t, "materials of the test organization", http.StatusOK, call(t, http.MethodGet, "/materials?limit=10000", nil, &after))
	if len(after) != len(before) {
		t.Errorf("other organizations lost gear: %d before, %d after", len(before), len(after))
	}
}

// A device with a wrong clock must not file its inspections under another
// day: the server takes the clock's error out of the date.
func TestCheckDateSurvivesAWrongDeviceClock(t *testing.T) {
	mt := createType(t, "Clock type", 365)
	stamp := func(at time.Time) string { return at.UTC().Format(time.RFC3339) }
	// The check the server stored under this ID.
	dateOf := func(materialID, checkID int) time.Time {
		t.Helper()
		for _, c := range getMaterial(t, materialID).Checks {
			if c.ID == checkID {
				return c.Date
			}
		}
		t.Fatalf("check %d not found", checkID)
		return time.Time{}
	}
	near := func(what string, got, want time.Time) {
		t.Helper()
		if d := got.Sub(want).Abs(); d > time.Minute {
			t.Errorf("%s: want about %s, got %s", what, stamp(want), stamp(got))
		}
	}
	// The device believes it is a day in January.
	wrong := time.Date(2026, 1, 10, 17, 48, 0, 0, time.UTC)

	var scanned struct {
		CheckID int `json:"check_id"`
	}
	live := createMaterial(t, "CLOCK-LIVE-0001", mt.ID, "2025-01-10")
	body := map[string]any{"tag_id": "CLOCK-LIVE-0001", "result": "Passed", "client_id": "61111111-1111-4111-8111-111111111111",
		"date": stamp(wrong), "sent_at": stamp(wrong)}
	wantStatus(t, "scan with a wrong clock", http.StatusOK, call(t, http.MethodPost, "/scans", body, &scanned))
	near("live scan", dateOf(live.ID, scanned.CheckID), time.Now())

	// An older app sends no sent_at; a scan is still made now.
	old := createMaterial(t, "CLOCK-OLD-0001", mt.ID, "2025-01-10")
	body = map[string]any{"tag_id": "CLOCK-OLD-0001", "result": "Passed", "client_id": "62222222-2222-4222-8222-222222222222", "date": stamp(wrong)}
	wantStatus(t, "scan without sent_at", http.StatusOK, call(t, http.MethodPost, "/scans", body, &scanned))
	near("scan without sent_at", dateOf(old.ID, scanned.CheckID), time.Now())

	var added struct {
		ID int `json:"id"`
	}
	// An inspection that waited an hour on the device keeps that hour.
	queued := createMaterial(t, "CLOCK-QUEUED-0001", mt.ID, "2025-01-10")
	path := fmt.Sprintf("/materials/%d/checks", queued.ID)
	body = map[string]any{"result": "Passed", "client_id": "63333333-3333-4333-8333-333333333333",
		"date": stamp(wrong.Add(-time.Hour)), "sent_at": stamp(wrong)}
	wantStatus(t, "queued check", http.StatusCreated, call(t, http.MethodPost, path, body, &added))
	near("queued check", dateOf(queued.ID, added.ID), time.Now().Add(-time.Hour))

	// The same with a right clock is left alone.
	body = map[string]any{"result": "Passed", "client_id": "64444444-4444-4444-8444-444444444444",
		"date": stamp(time.Now().Add(-3 * time.Hour)), "sent_at": stamp(time.Now())}
	wantStatus(t, "queued check, right clock", http.StatusCreated, call(t, http.MethodPost, path, body, &added))
	near("queued check, right clock", dateOf(queued.ID, added.ID), time.Now().Add(-3*time.Hour))

	// A day a person chose, and a date from a client that says nothing about
	// its clock, stay as they are.
	body = map[string]any{"result": "Passed", "date": "2025-03-04", "sent_at": stamp(wrong)}
	wantStatus(t, "chosen day", http.StatusCreated, call(t, http.MethodPost, path, body, &added))
	near("chosen day", dateOf(queued.ID, added.ID), time.Date(2025, 3, 4, 0, 0, 0, 0, time.UTC))
	body = map[string]any{"result": "Passed", "date": "2025-06-01T09:30:00Z"}
	wantStatus(t, "no sent_at", http.StatusCreated, call(t, http.MethodPost, path, body, &added))
	near("no sent_at", dateOf(queued.ID, added.ID), time.Date(2025, 6, 1, 9, 30, 0, 0, time.UTC))

	// No inspection lies in the future.
	body = map[string]any{"result": "Passed", "date": stamp(time.Now().Add(48 * time.Hour))}
	wantStatus(t, "future date", http.StatusCreated, call(t, http.MethodPost, path, body, &added))
	near("future date", dateOf(queued.ID, added.ID), time.Now())
}

// The statistics name the gear in use that has no inspection in the range,
// and the PDF report shows it on request, for the chosen types only.
func TestStatisticsListOpenGear(t *testing.T) {
	mt := createType(t, "Open type", 365)
	other := createType(t, "Open other type", 365)
	done := createMaterial(t, "OPEN-DONE-0001", mt.ID, "")                // inspected now
	open := createMaterial(t, "OPEN-TODO-0001", mt.ID, "2025-01-10")      // inspected long ago
	gone := createMaterial(t, "OPEN-GONE-0001", mt.ID, "2025-01-10")      // discarded now
	alien := createMaterial(t, "OPEN-OTHER-0001", other.ID, "2025-01-10") // another type, open
	wantStatus(t, "discard", http.StatusCreated,
		call(t, http.MethodPost, fmt.Sprintf("/materials/%d/checks", gone.ID), map[string]any{"result": "Discarded"}, nil))

	today := time.Now().UTC().Format("2006-01-02")
	var stats struct {
		Summary []struct {
			MaterialTypeID int `json:"material_type_id"`
			PassedCount    int `json:"passed_count"`
			DiscardedCount int `json:"discarded_count"`
		} `json:"summary"`
		Open []struct {
			ID             int        `json:"id"`
			MaterialTypeID int        `json:"material_type_id"`
			LastCheckDate  *time.Time `json:"last_check_date"`
		} `json:"open"`
	}
	wantStatus(t, "statistics", http.StatusOK,
		call(t, http.MethodGet, "/statistics?start_date="+today+"&end_date="+today, nil, &stats))

	isOpen := map[int]bool{}
	for _, m := range stats.Open {
		isOpen[m.ID] = true
		if m.ID == open.ID && (m.MaterialTypeID != mt.ID || m.LastCheckDate == nil || m.LastCheckDate.Year() != 2025) {
			t.Errorf("open gear carries the wrong type or last inspection: %+v", m)
		}
	}
	if !isOpen[open.ID] || !isOpen[alien.ID] {
		t.Errorf("gear without an inspection in the range is missing from open: %+v", stats.Open)
	}
	if isOpen[done.ID] || isOpen[gone.ID] {
		t.Errorf("inspected or discarded gear is listed as open: %+v", stats.Open)
	}
	for _, row := range stats.Summary {
		if row.MaterialTypeID == mt.ID && (row.PassedCount != 1 || row.DiscardedCount != 1) {
			t.Errorf("summary of the type: want 1 passed and 1 discarded, got %+v", row)
		}
	}

	// A range that ended before the gear existed has nothing open in it.
	wantStatus(t, "statistics of an old range", http.StatusOK,
		call(t, http.MethodGet, "/statistics?start_date=2020-01-01&end_date=2020-12-31", nil, &stats))
	for _, m := range stats.Open {
		if m.ID == open.ID {
			t.Error("gear is open in a range that ended before it was added")
		}
	}

	pdf := func(query string) *httptest.ResponseRecorder {
		return send(http.MethodGet, "/export/pdf?start_date="+today+"&end_date="+today+"&title=Test"+query, testToken, testOrganization, nil)
	}
	plain := pdf("")
	if plain.Code != http.StatusOK || !bytes.HasPrefix(plain.Body.Bytes(), []byte("%PDF")) {
		t.Fatalf("report: want a PDF, got status %d", plain.Code)
	}
	// The other type has open gear only: no report of its inspections, but
	// one of what is still to do.
	wantStatus(t, "report of a type without inspections", http.StatusNotFound,
		pdf(fmt.Sprintf("&types=%d", other.ID)).Code)
	onlyOpen := pdf(fmt.Sprintf("&types=%d&sections=open", other.ID))
	if onlyOpen.Code != http.StatusOK || !bytes.HasPrefix(onlyOpen.Body.Bytes(), []byte("%PDF")) {
		t.Errorf("report of open gear: want a PDF, got status %d", onlyOpen.Code)
	}
	both := pdf("&sections=checked,open")
	if both.Code != http.StatusOK || both.Body.Len() <= plain.Body.Len() {
		t.Errorf("report with both sections: status %d, %d bytes against %d without the open gear",
			both.Code, both.Body.Len(), plain.Body.Len())
	}
}

func TestRepairKeepsTheDiscardAndReactivates(t *testing.T) {
	mt := createType(t, "Repair type", 365)
	created := createMaterial(t, "REPAIR-0001", mt.ID, "2025-01-10")
	path := fmt.Sprintf("/materials/%d/checks", created.ID)

	wantStatus(t, "discard", http.StatusCreated, call(t, http.MethodPost, path, map[string]any{"result": "Discarded", "note": "Nocke verschlissen"}, nil))

	wantStatus(t, "repair without a note", http.StatusBadRequest, call(t, http.MethodPost, path, map[string]any{"result": "Passed", "repair": true, "note": "  "}, nil))
	wantStatus(t, "repair that discards", http.StatusBadRequest, call(t, http.MethodPost, path, map[string]any{"result": "Discarded", "repair": true, "note": "x"}, nil))
	wantStatus(t, "note too long", http.StatusBadRequest, call(t, http.MethodPost, path, map[string]any{"result": "Passed", "note": strings.Repeat("ä", 1001)}, nil))
	if detail := getMaterial(t, created.ID); detail.Active || len(detail.Checks) != 2 {
		t.Fatalf("refused inspections must change nothing, got active=%v and %d checks", detail.Active, len(detail.Checks))
	}

	repair := map[string]any{"result": "Passed", "repair": true, "note": " Nocke getauscht "}
	wantStatus(t, "repair", http.StatusCreated, call(t, http.MethodPost, path, repair, nil))

	detail := getMaterial(t, created.ID)
	if !detail.Active {
		t.Error("repaired gear should be in use again")
	}
	if len(detail.Checks) != 3 {
		t.Fatalf("want the initial check, the discard and the repair, got %d checks", len(detail.Checks))
	}
	// Newest first.
	if c := detail.Checks[0]; !c.Repair || c.Result != "Passed" || c.Note != "Nocke getauscht" {
		t.Errorf("want a passed repair with the trimmed note, got %+v", c)
	}
	if c := detail.Checks[1]; c.Result != "Discarded" || c.Repair || c.Note != "Nocke verschlissen" {
		t.Errorf("the discard should stay in the history with its note, got %+v", c)
	}

	// Deactivating and reactivating later must not take the old discard away.
	active := fmt.Sprintf("/materials/%d/active", created.ID)
	wantStatus(t, "deactivate", http.StatusOK, call(t, http.MethodPatch, active, map[string]any{"active": false}, nil))
	wantStatus(t, "reactivate", http.StatusOK, call(t, http.MethodPatch, active, map[string]any{"active": true}, &detail))
	if len(detail.Checks) != 3 || detail.Checks[1].Note != "Nocke verschlissen" {
		t.Errorf("reactivating after a repair should keep all 3 checks, got %d", len(detail.Checks))
	}

	// A discard that is the newest inspection is still taken back.
	wantStatus(t, "discard again", http.StatusCreated, call(t, http.MethodPost, path, map[string]any{"result": "Discarded"}, nil))
	wantStatus(t, "undo", http.StatusOK, call(t, http.MethodPatch, active, map[string]any{"active": true}, &detail))
	if len(detail.Checks) != 3 || !detail.Active {
		t.Errorf("undoing the newest discard should leave 3 checks and active gear, got %d, active=%v", len(detail.Checks), detail.Active)
	}
}
