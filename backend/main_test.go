package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"github.com/RackLog/racklog/backend/database"
	"github.com/RackLog/racklog/backend/handlers"
	"github.com/RackLog/racklog/backend/models"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/go-chi/chi/v5"
)

var testRouter *chi.Mux
var testDB *sql.DB

func TestMain(m *testing.M) {
	// Setup
	dbDriver := "sqlite3"
	dbSource := ":memory:"

	var err error
	testDB, err = database.InitDB(dbDriver, dbSource)
	if err != nil {
		log.Fatalf("Failed to initialize test database: %v", err)
	}
	defer testDB.Close()

	// Apply migrations
	if err := database.Migrate(testDB); err != nil {
		log.Fatalf("Failed to apply migrations: %v", err)
	}

	// Initialize router
	testRouter = chi.NewRouter()
	setupRoutes(testRouter, testDB)

	// Run tests
	exitCode := m.Run()

	// Teardown
	cleanupDB()
	os.Exit(exitCode)
}

func setupRoutes(r *chi.Mux, db *sql.DB) {
	getDB := func() *sql.DB {
		return db
	}

	r.Route("/api", func(r chi.Router) {
		r.Post("/login", handlers.Login())
		r.Post("/refresh", handlers.Refresh())
		r.Post("/logout", handlers.Logout())

		r.Group(func(r chi.Router) {
			r.Use(handlers.AuthMiddleware)
			// Material Types
			r.Get("/material-types", handlers.GetMaterialTypes(getDB))
			r.Post("/material-types", handlers.CreateMaterialType(getDB))
			r.Put("/material-types/{id}", handlers.UpdateMaterialType(getDB))
			r.Delete("/material-types/{id}", handlers.DeleteMaterialType(getDB))

			// Materials
			r.Get("/materials", handlers.SearchMaterials(getDB))
			r.Get("/materials/{id}", handlers.GetMaterial(getDB))
			r.Post("/materials", handlers.CreateMaterial(getDB))
			r.Put("/materials/{id}", handlers.UpdateMaterial(getDB))
			r.Delete("/materials/{id}", handlers.DeleteMaterial(getDB))
			r.Patch("/materials/{id}/active", handlers.ToggleMaterialActive(getDB))

			// Checks
			r.Post("/materials/{id}/checks", handlers.AddCheck(getDB))
		})
	})
}

func cleanupDB() {
	testDB.Exec("DELETE FROM checks")
	testDB.Exec("DELETE FROM material")
	testDB.Exec("DELETE FROM material_type")
}

func executeRequest(req *http.Request) *httptest.ResponseRecorder {
	rr := httptest.NewRecorder()
	testRouter.ServeHTTP(rr, req)
	return rr
}

func checkStatusCode(t *testing.T, expected, actual int) {
	if expected != actual {
		t.Errorf("Expected status code %d. Got %d", expected, actual)
	}
}

func TestLogin(t *testing.T) {
	loginData := map[string]string{
		"username": "admin",
		"password": "supersecret",
	}
	body, _ := json.Marshal(loginData)

	req, _ := http.NewRequest("POST", "/api/login", bytes.NewBuffer(body))
	req.Header.Set("Content-Type", "application/json")

	response := executeRequest(req)
	checkStatusCode(t, http.StatusOK, response.Code)

	var loginResp handlers.LoginResponse
	json.Unmarshal(response.Body.Bytes(), &loginResp)

	if loginResp.AccessToken == "" {
		t.Error("Expected an access token, but got an empty string")
	}
}

func TestMaterialTypesEndpointUnauthenticated(t *testing.T) {
	req, _ := http.NewRequest("GET", "/api/material-types", nil)
	response := executeRequest(req)
	checkStatusCode(t, http.StatusUnauthorized, response.Code)
}

func TestCreateMaterialType(t *testing.T) {
	// First, log in to get a token
	loginData := map[string]string{"username": "admin", "password": "supersecret"}
	body, _ := json.Marshal(loginData)
	req, _ := http.NewRequest("POST", "/api/login", bytes.NewBuffer(body))
	response := executeRequest(req)

	var loginResp handlers.LoginResponse
	json.Unmarshal(response.Body.Bytes(), &loginResp)
	token := loginResp.AccessToken

	// Now, create a material type
	mtData := map[string]string{"name": "Test Type"}
	body, _ = json.Marshal(mtData)
	req, _ = http.NewRequest("POST", "/api/material-types", bytes.NewBuffer(body))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")

	response = executeRequest(req)
	checkStatusCode(t, http.StatusOK, response.Code)
}

func TestCreateMaterial(t *testing.T) {
	// First, log in to get a token
	loginData := map[string]string{"username": "admin", "password": "supersecret"}
	body, _ := json.Marshal(loginData)
	req, _ := http.NewRequest("POST", "/api/login", bytes.NewBuffer(body))
	response := executeRequest(req)

	var loginResp handlers.LoginResponse
	json.Unmarshal(response.Body.Bytes(), &loginResp)
	token := loginResp.AccessToken

	// Create a material type first
	mtData := map[string]string{"name": "Test Type for Material"}
	body, _ = json.Marshal(mtData)
	req, _ = http.NewRequest("POST", "/api/material-types", bytes.NewBuffer(body))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	response = executeRequest(req)
	checkStatusCode(t, http.StatusOK, response.Code)

	var mtResp models.MaterialType
	json.Unmarshal(response.Body.Bytes(), &mtResp)

	// Now, create a material
	materialData := map[string]interface{}{
		"uuid":                 "test-uuid-123",
		"alt_name":             "Test Material",
		"material_type_id":     mtResp.ID,
		"initial_check_date":   "2025-01-01T00:00:00Z",
		"initial_check_result": "Passed",
	}
	body, _ = json.Marshal(materialData)
	req, _ = http.NewRequest("POST", "/api/materials", bytes.NewBuffer(body))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")

	response = executeRequest(req)
	checkStatusCode(t, http.StatusCreated, response.Code)

	var materialResp models.MaterialDetail
	json.Unmarshal(response.Body.Bytes(), &materialResp)

	if materialResp.UUID != "test-uuid-123" {
		t.Errorf("Expected material UUID to be 'test-uuid-123', got '%s'", materialResp.UUID)
	}
	if materialResp.MaterialTypeID != mtResp.ID {
		t.Errorf("Expected material type ID to be %d, got %d", mtResp.ID, materialResp.MaterialTypeID)
	}
	if len(materialResp.Checks) != 1 {
		t.Errorf("Expected 1 check, got %d", len(materialResp.Checks))
	}
}
