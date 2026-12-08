package handlers

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/RackLog/racklog/backend/scannable"
)

// ImportScannable imports the inventory export of Scannable: a multipart
// form with "file", "check_interval_days" (the interval of new types that
// the catalog has none for, 0 or empty for none) and "dry_run" ("true" only
// reports what would happen). Material types and collections are created as
// needed, so it is for admins. Answers with a scannable.Result.
func ImportScannable(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		organizationID, ok := r.Context().Value("organization_id").(int)
		if !ok {
			http.Error(w, "organization_id not found in context", http.StatusInternalServerError)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, scannable.MaxSize+1<<20)
		if err := r.ParseMultipartForm(scannable.MaxSize); err != nil {
			http.Error(w, "failed to parse multipart form", http.StatusBadRequest)
			return
		}
		file, _, err := r.FormFile("file")
		if err != nil {
			http.Error(w, "file is required", http.StatusBadRequest)
			return
		}
		defer file.Close()

		opts := scannable.Options{OrganizationID: organizationID, DryRun: r.FormValue("dry_run") == "true"}
		if s := strings.TrimSpace(r.FormValue("check_interval_days")); s != "" {
			days, err := strconv.Atoi(s)
			if err != nil || days < 0 || days > 3650 {
				http.Error(w, "check_interval_days must be a number from 0 to 3650", http.StatusBadRequest)
				return
			}
			opts.CheckIntervalDays = days
		}

		rows, err := scannable.Parse(file)
		if err == nil {
			var result *scannable.Result
			result, err = scannable.Run(r.Context(), getDB(), rows, opts)
			if err == nil {
				w.Header().Set("Content-Type", "application/json")
				json.NewEncoder(w).Encode(result)
				return
			}
		}
		if errors.Is(err, scannable.ErrNotAnExport) {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		serverError(w, r, err)
	}
}
