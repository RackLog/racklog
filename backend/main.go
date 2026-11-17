package main

import (
	"context"
	"database/sql"
	"github.com/RackLog/racklog/backend/database"
	"github.com/RackLog/racklog/backend/handlers"
	"log"
	"mime"
	"net/http"
	"os"
	"strconv"
	"sync"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	_ "github.com/lib/pq"
)

var (
	currentDB *sql.DB
	dbMutex   sync.RWMutex
)

func main() {
	// Get configuration from environment or use defaults
	dbDriver := os.Getenv("DB_DRIVER")
	if dbDriver == "" {
		dbDriver = "sqlite3"
	}

	dbSource := os.Getenv("DB_SOURCE")
	if dbSource == "" {
		dbSource = "./data/0materials.db"
	}

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	if err := handlers.ValidateConfig(); err != nil {
		log.Fatalf("Invalid configuration: %v", err)
	}

	db, err := database.InitDB(dbDriver, dbSource)
	if err != nil {
		log.Fatalf("Failed to initialize database: %v", err)
	}
	defer db.Close()

	// Apply migrations
	if err := database.Migrate(db); err != nil {
		log.Fatalf("Failed to apply database migrations: %v", err)
	}

	// Initialize global DB
	currentDB = db

	// Get current DB function - returns the current database connection
	getDB := func() *sql.DB {
		dbMutex.RLock()
		defer dbMutex.RUnlock()
		return currentDB
	}

	r := newRouter(getDB)

	// Serve the built web app if there is one. Without it the server is API-only.
	frontendDir := os.Getenv("FRONTEND_DIR")
	if frontendDir == "" {
		frontendDir = "/app/web"
	}
	// Go does not know this extension, and browsers want the right type.
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
	if info, err := os.Stat(frontendDir); err == nil && info.IsDir() {
		r.Handle("/*", http.FileServer(http.Dir(frontendDir)))
	} else {
		log.Printf("No web app found at %s, serving the API only", frontendDir)
	}

	log.Printf("Starting server on :%s", port)
	if err := http.ListenAndServe(":"+port, r); err != nil {
		log.Fatalf("Failed to start server: %v", err)
	}
}

// newRouter builds the API routes. The tests use it too, so they exercise
// the same middleware as the real server.
func newRouter(getDB func() *sql.DB) *chi.Mux {
	r := chi.NewRouter()
	r.Use(middleware.Logger)
	r.Use(middleware.Recoverer)

	// API routes
	r.Route("/api", func(r chi.Router) {
		// Public routes (no authentication required)
		r.Post("/login", handlers.Login())
		r.Post("/refresh", handlers.Refresh())
		r.Post("/logout", handlers.Logout())

		// Protected routes (authentication required, no mandate required)
		r.Group(func(r chi.Router) {
			r.Use(handlers.AuthMiddleware)

			// Mandat routes (no mandate header required to list/create mandates)
			r.Get("/mandats", handlers.GetMandats(getDB()))
			r.Post("/mandats", handlers.CreateMandate(getDB()))
			r.Post("/mandats/set-default", handlers.SetDefaultMandate(getDB()))
		})

		// Protected routes with mandate context
		r.Group(func(r chi.Router) {
			r.Use(handlers.AuthMiddleware)
			r.Use(MandateMiddleware) // Add mandate middleware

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
			r.Post("/materials/bulk-update", handlers.BulkUpdateMaterials(getDB))

			// Material Links
			r.Get("/materials/{id}/links", handlers.GetMaterialLinks(getDB))

			// Material Groups
			r.Get("/material-groups", handlers.GetMaterialGroups(getDB))
			r.Post("/material-groups", handlers.CreateMaterialGroup(getDB))
			r.Delete("/material-groups/{group_id}", handlers.DeleteMaterialGroup(getDB))
			r.Post("/materials/{id}/groups", handlers.AddMaterialToGroup(getDB))
			r.Post("/material-groups/merge", handlers.MergeMaterialGroups(getDB))
			r.Delete("/materials/{id}/groups/{group_id}", handlers.RemoveMaterialFromGroup(getDB))

			// Checks
			r.Post("/materials/{id}/checks", handlers.AddCheck(getDB))

			// Import
			r.Post("/import/csv", handlers.ImportCSV(getDB))

			// Statistics
			r.Get("/statistics", handlers.GetStatistics(getDB))

			// Export
			r.Get("/export/pdf", handlers.ExportPDF(getDB))
		})
	})

	return r
}

// MandateMiddleware is a middleware that extracts the mandate_id from the request
// and adds it to the context.
func MandateMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mandateIDStr := r.Header.Get("X-Mandate-ID")
		if mandateIDStr == "" {
			http.Error(w, "X-Mandate-ID header is required", http.StatusBadRequest)
			return
		}

		mandateID, err := strconv.Atoi(mandateIDStr)
		if err != nil {
			http.Error(w, "Invalid X-Mandate-ID header", http.StatusBadRequest)
			return
		}

		ctx := context.WithValue(r.Context(), "mandate_id", mandateID)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}
