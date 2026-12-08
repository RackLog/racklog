package main

import (
	"database/sql"
	"fmt"
	"github.com/RackLog/racklog/backend/database"
	"github.com/RackLog/racklog/backend/handlers"
	"github.com/RackLog/racklog/backend/models"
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

	// Only for the browser tests, which register many accounts from one address.
	if os.Getenv("RATE_LIMITS") == "off" {
		log.Printf("RATE_LIMITS=off: sign-in and registration are not rate limited")
		handlers.RateLimitsEnabled = false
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
		r.With(handlers.RateLimit(60, time.Minute)).Get("/imprint", handlers.GetImprint(getDB))
		r.Group(func(r chi.Router) {
			r.Use(handlers.RateLimit(20, time.Minute))
			r.Post("/login", handlers.Login(getDB))
			r.Post("/register", handlers.Register(getDB))
			r.Get("/invitations/lookup", handlers.LookupInvitation(getDB))
			r.Get("/platform-invitations/lookup", handlers.LookupPlatformInvitation(getDB))
			r.Get("/password-reset/lookup", handlers.LookupPasswordReset(getDB))
			r.Post("/password-reset", handlers.ResetPasswordWithLink(getDB))
			// A sign-off link, opened by an external inspector without an account.
			r.Get("/sign-off-links/lookup", handlers.LookupSignOffLink(getDB))
			r.Post("/sign-off-links/sign", handlers.SignSignOffLink(getDB))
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
			r.With(handlers.RateLimit(20, time.Minute)).Post("/platform-invitations/accept", handlers.AcceptPlatformInvitation(getDB))
		})

		// The instance admin area. No organization; the rights are checked
		// in the database on every request.
		r.Route("/admin", func(r chi.Router) {
			r.Use(handlers.AuthMiddleware)

			// User managers and full instance admins.
			r.Group(func(r chi.Router) {
				r.Use(handlers.RequireInstanceAdmin(getDB, models.AdminLevelUsers))
				r.Get("/overview", handlers.AdminOverview(getDB))
				r.Get("/users", handlers.AdminListUsers(getDB))
				// Changing is_instance_admin or is_user_manager needs the full level, checked in the handler.
				r.Put("/users/{id}/rights", handlers.AdminSetUserRights(getDB))
				r.Post("/users/{id}/password-link", handlers.AdminPasswordLink(getDB))
				r.Post("/users/{id}/logout", handlers.AdminLogoutUser(getDB))
				r.Post("/users/{id}/disable", handlers.AdminDisableUser(getDB))
				r.Post("/users/{id}/enable", handlers.AdminEnableUser(getDB))
				r.Get("/platform-invitations", handlers.AdminListInvitations(getDB))
				r.Post("/platform-invitations", handlers.AdminCreateInvitation(getDB))
				r.Delete("/platform-invitations/{id}", handlers.AdminRevokeInvitation(getDB))
				r.Get("/organizations", handlers.AdminListOrganizations(getDB))
				r.Get("/events", handlers.AdminListEvents(getDB))
			})

			// Full instance admins only.
			r.Group(func(r chi.Router) {
				r.Use(handlers.RequireInstanceAdmin(getDB, models.AdminLevelFull))
				r.Delete("/users/{id}", handlers.AdminDeleteUser(getDB))
				r.Put("/organizations/{id}/owner", handlers.AdminSetOwner(getDB))
				r.Delete("/organizations/{id}", handlers.AdminDeleteOrganization(getDB))
				r.Get("/settings", handlers.AdminGetSettings(getDB))
				r.Put("/settings", handlers.AdminUpdateSettings(getDB))
			})
		})

		// Inside the organization named by the X-Organization-ID header. The
		// user must be a member; what they may do depends on their role.
		r.Group(func(r chi.Router) {
			r.Use(handlers.AuthMiddleware)
			r.Use(handlers.RequireOrganization(getDB))

			// Every member, including viewers: read everything.
			r.Get("/organization", handlers.GetOrganization(getDB))
			r.Get("/organization/logo", handlers.GetOrganizationLogo(getDB))
			r.Get("/material-types", handlers.GetMaterialTypes(getDB))
			r.Get("/catalog", handlers.GetCatalog())
			r.Get("/materials", handlers.SearchMaterials(getDB))
			r.Get("/materials/{id}", handlers.GetMaterial(getDB))
			r.Get("/materials/{id}/links", handlers.GetMaterialLinks(getDB))
			r.Get("/material-groups", handlers.GetMaterialGroups(getDB))
			r.Get("/collections", handlers.GetCollections(getDB))
			r.Get("/materials/{id}/photos", handlers.GetMaterialPhotos(getDB))
			r.Get("/photos/{id}", handlers.GetPhoto(getDB))
			r.Get("/statistics", handlers.GetStatistics(getDB))
			r.Get("/export/pdf", handlers.ExportPDF(getDB))
			r.Get("/sign-offs", handlers.ListSignOffs(getDB))
			r.Get("/sign-offs/{id}", handlers.GetSignOff(getDB))
			r.Get("/sign-offs/{id}/pdf", handlers.SignOffPDF(getDB))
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
				r.Post("/checks/photo", handlers.UploadCheckPhoto(getDB))
				r.Delete("/photos/{id}", handlers.DeletePhoto(getDB))

				r.Post("/sign-offs", handlers.CreateSignOff(getDB))
				r.Delete("/sign-offs/{id}", handlers.DeleteSignOff(getDB))
				r.Post("/sign-offs/{id}/sign", handlers.SignSignOffAsMember(getDB))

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

				r.Post("/collections", handlers.CreateCollection(getDB))
				r.Post("/collections/order", handlers.OrderCollections(getDB))
				r.Put("/collections/{id}", handlers.UpdateCollection(getDB))
				r.Delete("/collections/{id}", handlers.DeleteCollection(getDB))

				// Creates material types and collections as it goes.
				r.Post("/import/scannable", handlers.ImportScannable(getDB))

				r.Patch("/organization", handlers.UpdateOrganization(getDB))
				r.Put("/organization/logo", handlers.PutOrganizationLogo(getDB))
				r.Delete("/organization/logo", handlers.DeleteOrganizationLogo(getDB))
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
