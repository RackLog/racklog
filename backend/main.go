package main

import (
	"database/sql"
	"fmt"
	"github.com/RackLog/racklog/backend/database"
	"github.com/RackLog/racklog/backend/handlers"
	"log"
	"mime"
	"net/http"
	"os"
	"sync"
	"time"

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

	// With a command as first argument the server does that and exits.
	if len(os.Args) > 1 {
		var err error
		switch os.Args[1] {
		case importCommand:
			err = runLegacyImport(dbDriver, dbSource, os.Args[2:])
		case resetPasswordCommand:
			err = runResetPassword(dbDriver, dbSource, os.Args[2:])
		default:
			err = fmt.Errorf("unknown command %q, there are %s and %s", os.Args[1], importCommand, resetPasswordCommand)
		}
		if err != nil {
			log.Fatal(err)
		}
		return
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

	// A fresh or upgraded installation gets its first user from the environment.
	if err := handlers.EnsureFirstUser(db); err != nil {
		log.Fatalf("Failed to set up the first user: %v", err)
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

	r.Route("/api", func(r chi.Router) {
		// Public: no login needed. Each client address gets a limited number
		// of attempts, see handlers/ratelimit.go.
		r.Get("/config", handlers.GetConfig())
		r.Group(func(r chi.Router) {
			r.Use(handlers.RateLimit(20, time.Minute))
			r.Post("/login", handlers.Login(getDB))
			r.Post("/register", handlers.Register(getDB))
			r.Get("/invitations/lookup", handlers.LookupInvitation(getDB))
		})
		r.Group(func(r chi.Router) {
			// The web app asks for a new access token every few minutes.
			r.Use(handlers.RateLimit(120, time.Minute))
			r.Post("/refresh", handlers.Refresh(getDB))
			r.Post("/logout", handlers.Logout(getDB))
		})

		// Signed in, but not tied to one organization.
		r.Group(func(r chi.Router) {
			r.Use(handlers.AuthMiddleware)

			r.Get("/me", handlers.Me(getDB))
			r.Patch("/me", handlers.UpdateProfile(getDB))
			r.Post("/me/password", handlers.ChangePassword(getDB))
			r.Get("/me/overview", handlers.Overview(getDB))
			r.Post("/organizations", handlers.CreateOrganization(getDB))
			r.With(handlers.RateLimit(20, time.Minute)).Post("/invitations/accept", handlers.AcceptInvitation(getDB))
		})

		// Inside the organization named by the X-Organization-ID header. The
		// user must be a member; what they may do depends on their role.
		r.Group(func(r chi.Router) {
			r.Use(handlers.AuthMiddleware)
			r.Use(handlers.RequireOrganization(getDB))

			// Every member, including viewers: read everything.
			r.Get("/organization", handlers.GetOrganization(getDB))
			r.Get("/material-types", handlers.GetMaterialTypes(getDB))
			r.Get("/catalog", handlers.GetCatalog())
			r.Get("/materials", handlers.SearchMaterials(getDB))
			r.Get("/materials/{id}", handlers.GetMaterial(getDB))
			r.Get("/materials/{id}/links", handlers.GetMaterialLinks(getDB))
			r.Get("/material-groups", handlers.GetMaterialGroups(getDB))
			r.Get("/statistics", handlers.GetStatistics(getDB))
			r.Get("/export/pdf", handlers.ExportPDF(getDB))
			// Admins remove others; everyone may remove themselves (leave).
			r.Delete("/members/{userID}", handlers.RemoveMember(getDB))

			// Inspectors: gear, inspections and groups.
			r.Group(func(r chi.Router) {
				r.Use(handlers.RequireRole(handlers.RoleInspector))

				r.Post("/materials", handlers.CreateMaterial(getDB))
				r.Put("/materials/{id}", handlers.UpdateMaterial(getDB))
				r.Delete("/materials/{id}", handlers.DeleteMaterial(getDB))
				r.Patch("/materials/{id}/active", handlers.ToggleMaterialActive(getDB))
				r.Patch("/materials/{id}/tag", handlers.SetMaterialTag(getDB))
				r.Post("/materials/bulk-update", handlers.BulkUpdateMaterials(getDB))
				r.Post("/materials/{id}/checks", handlers.AddCheck(getDB))
				r.Post("/scans", handlers.ScanCheck(getDB))
				r.Post("/import/csv", handlers.ImportCSV(getDB))

				r.Post("/material-groups", handlers.CreateMaterialGroup(getDB))
				r.Delete("/material-groups/{group_id}", handlers.DeleteMaterialGroup(getDB))
				r.Post("/material-groups/merge", handlers.MergeMaterialGroups(getDB))
				r.Post("/materials/{id}/groups", handlers.AddMaterialToGroup(getDB))
				r.Delete("/materials/{id}/groups/{group_id}", handlers.RemoveMaterialFromGroup(getDB))
			})

			// Admins: settings and people.
			r.Group(func(r chi.Router) {
				r.Use(handlers.RequireRole(handlers.RoleAdmin))

				r.Post("/material-types", handlers.CreateMaterialType(getDB))
				r.Put("/material-types/{id}", handlers.UpdateMaterialType(getDB))
				r.Delete("/material-types/{id}", handlers.DeleteMaterialType(getDB))

				r.Patch("/organization", handlers.UpdateOrganization(getDB))
				r.Get("/members", handlers.ListMembers(getDB))
				r.Patch("/members/{userID}", handlers.UpdateMember(getDB))
				r.Get("/invitations", handlers.ListInvitations(getDB))
				r.Post("/invitations", handlers.CreateInvitation(getDB))
				r.Delete("/invitations/{id}", handlers.DeleteInvitation(getDB))
			})

			// Owners: deleting the organization.
			r.Group(func(r chi.Router) {
				r.Use(handlers.RequireRole(handlers.RoleOwner))

				r.Delete("/organization", handlers.DeleteOrganization(getDB))
			})
		})
	})

	return r
}
