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
	"os"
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

func createMaterial(t *testing.T, uuid string, typeID int, checkDate string) models.MaterialDetail {
	t.Helper()
	var created models.MaterialDetail
	code := call(t, http.MethodPost, "/materials", map[string]any{
		"uuid":               uuid,
		"alt_name":           "Test " + uuid,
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
	json.Unmarshal(send(http.MethodGet, "/materials?uuid=ISOLATION-0001", strangerToken, strangerOrganization, nil).Body.Bytes(), &found)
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
		wantStatus(t, "search", http.StatusOK, call(t, http.MethodGet, "/materials?overdue=true&uuid=lifecycle-0001", nil, &found))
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
		update := map[string]any{"uuid": "LIFECYCLE-0002", "alt_name": "Renamed", "material_type_id": mt.ID}
		wantStatus(t, "update", http.StatusOK, call(t, http.MethodPut, path, update, nil))
		detail := getMaterial(t, created.ID)
		if len(detail.Checks) != 2 || detail.UUID != "LIFECYCLE-0002" {
			t.Errorf("want 2 checks and the new tag, got %d checks and %q", len(detail.Checks), detail.UUID)
		}
		if detail.IsOverdue {
			t.Error("a material checked today should not be overdue")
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

func TestDuplicateTagIsRejected(t *testing.T) {
	mt := createType(t, "Duplicate type", 365)
	createMaterial(t, "DUPLICATE-0001", mt.ID, "")

	code := call(t, http.MethodPost, "/materials", map[string]any{"uuid": "DUPLICATE-0001", "material_type_id": mt.ID}, nil)
	if code < 400 {
		t.Fatalf("creating a second material with the same tag should fail, got status %d", code)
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
