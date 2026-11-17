package main

// API tests. They need a PostgreSQL database, because the schema migrations
// use PostgreSQL syntax:
//
//	TEST_DATABASE_URL="host=localhost user=... password=... dbname=... sslmode=disable" go test ./...
//
// Without TEST_DATABASE_URL the tests are skipped. They work inside a mandate
// of their own and remove it afterwards, so other data in the database stays
// untouched. Do not point them at a production database anyway.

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
	"testing"
	"time"

	"github.com/RackLog/racklog/backend/database"
	"github.com/RackLog/racklog/backend/handlers"
	"github.com/RackLog/racklog/backend/models"
)

const (
	testUser     = "admin"
	testPassword = "test-password"
)

var (
	testRouter  http.Handler
	testToken   string
	testMandate int
)

func TestMain(m *testing.M) {
	dbSource := os.Getenv("TEST_DATABASE_URL")
	if dbSource == "" {
		fmt.Println("skipping API tests: TEST_DATABASE_URL is not set")
		os.Exit(0)
	}

	os.Setenv("ADMIN_USER", testUser)
	os.Setenv("ADMIN_PASS", testPassword)
	os.Setenv("JWT_SECRET", "test-secret-with-at-least-32-characters")
	handlers.LoadConfig()

	db, err := database.InitDB("postgres", dbSource)
	if err != nil {
		log.Fatalf("Failed to open the test database: %v", err)
	}
	if err := database.Migrate(db); err != nil {
		log.Fatalf("Failed to apply migrations: %v", err)
	}
	testRouter = newRouter(func() *sql.DB { return db })

	testToken = login(testUser, testPassword)
	if testToken == "" {
		log.Fatal("Login with the test credentials failed")
	}
	testMandate = createTestMandate()

	exitCode := m.Run()

	removeTestMandate(db, testMandate)
	db.Close()
	os.Exit(exitCode)
}

func login(username, password string) string {
	body, _ := json.Marshal(map[string]string{"username": username, "password": password})
	req := httptest.NewRequest(http.MethodPost, "/api/login", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	testRouter.ServeHTTP(rec, req)

	var resp handlers.LoginResponse
	json.Unmarshal(rec.Body.Bytes(), &resp)
	return resp.AccessToken
}

func createTestMandate() int {
	name := fmt.Sprintf("api-test-%d", time.Now().UnixNano())
	body, _ := json.Marshal(map[string]string{"name": name})
	req := httptest.NewRequest(http.MethodPost, "/api/mandats", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+testToken)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	testRouter.ServeHTTP(rec, req)

	var mandate models.Mandate
	if err := json.Unmarshal(rec.Body.Bytes(), &mandate); err != nil || mandate.ID == 0 {
		log.Fatalf("Failed to create the test mandate: %d %s", rec.Code, rec.Body.String())
	}
	return mandate.ID
}

func removeTestMandate(db *sql.DB, id int) {
	// Children first, because of the foreign keys.
	for _, table := range []string{"material_group_members", "material_groups", "checks", "material", "material_type"} {
		if _, err := db.Exec("DELETE FROM "+table+" WHERE mandate_id = $1", id); err != nil {
			log.Printf("cleanup of %s failed: %v", table, err)
		}
	}
	if _, err := db.Exec("DELETE FROM mandates WHERE id = $1", id); err != nil {
		log.Printf("cleanup of mandates failed: %v", err)
	}
}

// call sends an authenticated request for the test mandate. A non-nil body is
// sent as JSON, and a non-nil out receives the decoded JSON response.
func call(t *testing.T, method, path string, body, out any) int {
	t.Helper()

	var payload bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&payload).Encode(body); err != nil {
			t.Fatalf("encode request: %v", err)
		}
	}
	req := httptest.NewRequest(method, "/api"+path, &payload)
	req.Header.Set("Authorization", "Bearer "+testToken)
	req.Header.Set("X-Mandate-ID", strconv.Itoa(testMandate))
	req.Header.Set("Content-Type", "application/json")

	rec := httptest.NewRecorder()
	testRouter.ServeHTTP(rec, req)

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

func TestLoginRejectsWrongPassword(t *testing.T) {
	if token := login(testUser, "wrong"); token != "" {
		t.Fatal("login with a wrong password returned a token")
	}
}

func TestEndpointsRequireLoginAndMandate(t *testing.T) {
	rec := httptest.NewRecorder()
	testRouter.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/material-types", nil))
	wantStatus(t, "without token", http.StatusUnauthorized, rec.Code)

	req := httptest.NewRequest(http.MethodGet, "/api/material-types", nil)
	req.Header.Set("Authorization", "Bearer "+testToken)
	rec = httptest.NewRecorder()
	testRouter.ServeHTTP(rec, req)
	wantStatus(t, "without mandate header", http.StatusBadRequest, rec.Code)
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
