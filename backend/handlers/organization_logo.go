package handlers

// The logo of an organization, printed in the header of its PDF reports.
// Kept in the database, like the photos, so that the backup has it.

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"image"
	"image/draw"
	_ "image/gif"
	_ "image/jpeg"
	"image/png"
	"io"
	"net/http"
	"strconv"

	"github.com/RackLog/racklog/backend/models"
	"github.com/jung-kurt/gofpdf"
)

// MaxLogoBytes limits the file of a logo. The app scales logos down to well below it.
const MaxLogoBytes = 2 << 20

// maxLogoSide limits each side of a logo, in pixels.
const maxLogoSide = 2000

// The largest the header of a report prints a logo, in mm.
const (
	logoMaxWidth  = 35.0
	logoMaxHeight = 16.0
)

// reportLogoName is the name a report's PDF knows the logo by.
const reportLogoName = "organization-logo"

var reportLogoOptions = gofpdf.ImageOptions{ImageType: "PNG"}

// reportLogo is an organization's logo as the reports print it: a PNG of
// width × height pixels.
type reportLogo struct {
	data          []byte
	width, height int
}

var (
	errLogoFormat = errors.New("only PNG, JPEG and GIF images are accepted")
	errLogoSize   = fmt.Errorf("a logo may be at most %d pixels wide and high", maxLogoSide)
)

// normalizeLogo reads a PNG, JPEG or GIF and returns it as a PNG of 8 bits
// per channel, which the PDF reports can print, with its size in pixels.
// Transparency is kept.
func normalizeLogo(data []byte) ([]byte, int, int, error) {
	config, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "png" && format != "jpeg" && format != "gif") {
		return nil, 0, 0, errLogoFormat
	}
	if config.Width < 1 || config.Height < 1 || config.Width > maxLogoSide || config.Height > maxLogoSide {
		return nil, 0, 0, errLogoSize
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, 0, 0, errLogoFormat
	}
	// gofpdf reads neither 16-bit nor interlaced PNGs; a fresh 8-bit PNG is
	// neither.
	bounds := img.Bounds()
	plain := image.NewNRGBA(image.Rect(0, 0, bounds.Dx(), bounds.Dy()))
	draw.Draw(plain, plain.Bounds(), img, bounds.Min, draw.Src)
	var buf bytes.Buffer
	if err := png.Encode(&buf, plain); err != nil {
		return nil, 0, 0, err
	}
	if err := checkLogoPrintable(buf.Bytes()); err != nil {
		return nil, 0, 0, err
	}
	return buf.Bytes(), bounds.Dx(), bounds.Dy(), nil
}

// checkLogoPrintable puts the PNG into a PDF that is thrown away, to know
// that the reports can print it.
func checkLogoPrintable(data []byte) error {
	pdf := gofpdf.New("P", "mm", "A4", "")
	pdf.RegisterImageOptionsReader(reportLogoName, reportLogoOptions, bytes.NewReader(data))
	if err := pdf.Error(); err != nil {
		return fmt.Errorf("the logo cannot be printed: %w", err)
	}
	return nil
}

// fitLogo is the size, in mm, at which the header prints a logo of width ×
// height pixels: as large as fits logoMaxWidth × logoMaxHeight.
func fitLogo(width, height int) (float64, float64) {
	if width <= 0 || height <= 0 {
		return 0, 0
	}
	w := logoMaxWidth
	h := w * float64(height) / float64(width)
	if h > logoMaxHeight {
		h = logoMaxHeight
		w = h * float64(width) / float64(height)
	}
	return w, h
}

// readReportLogo reads the organization's logo, nil when it has none.
func readReportLogo(ctx context.Context, db *sql.DB, organizationID int) (*reportLogo, error) {
	var logo reportLogo
	err := db.QueryRowContext(ctx,
		`SELECT data, width, height FROM organization_logos WHERE organization_id = $1`, organizationID).
		Scan(&logo.data, &logo.width, &logo.height)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("reading the logo failed: %w", err)
	}
	return &logo, nil
}

// GetOrganizationLogo: GET /api/organization/logo → the logo as PNG. Viewer.
// 404 when the organization has none.
func GetOrganizationLogo(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		logo, err := readReportLogo(r.Context(), getDB(), currentOrganizationID(r))
		if err != nil {
			serverError(w, r, err)
			return
		}
		if logo == nil {
			http.Error(w, "the organization has no logo", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Content-Length", strconv.Itoa(len(logo.data)))
		w.Header().Set("X-Content-Type-Options", "nosniff")
		// It changes when an admin uploads another.
		w.Header().Set("Cache-Control", "private, no-cache")
		w.WriteHeader(http.StatusOK)
		w.Write(logo.data)
	}
}

// PutOrganizationLogo: PUT /api/organization/logo, multipart field "logo"
// with a PNG, JPEG or GIF. Admin. Replaces the logo there was. 200
// models.OrganizationLogo; 413 above 2 MB; 415 for other files; 400 above
// 2000 pixels on a side.
func PutOrganizationLogo(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// Room for the multipart framing around the image.
		r.Body = http.MaxBytesReader(w, r.Body, MaxLogoBytes+64<<10)
		file, _, err := r.FormFile("logo")
		if err != nil {
			var tooLarge *http.MaxBytesError
			if errors.As(err, &tooLarge) {
				http.Error(w, "the logo is too large", http.StatusRequestEntityTooLarge)
				return
			}
			http.Error(w, "the multipart field \"logo\" is required", http.StatusBadRequest)
			return
		}
		defer file.Close()
		data, err := io.ReadAll(io.LimitReader(file, MaxLogoBytes+1))
		if err != nil {
			http.Error(w, "the logo could not be read", http.StatusBadRequest)
			return
		}
		if len(data) > MaxLogoBytes {
			http.Error(w, "the logo is too large", http.StatusRequestEntityTooLarge)
			return
		}
		normalized, width, height, err := normalizeLogo(data)
		switch {
		case errors.Is(err, errLogoFormat):
			http.Error(w, err.Error(), http.StatusUnsupportedMediaType)
			return
		case errors.Is(err, errLogoSize):
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		case err != nil:
			serverError(w, r, err)
			return
		}

		var updatedBy any
		if id := currentUserID(r); id != 0 {
			updatedBy = id
		}
		logo := models.OrganizationLogo{Width: width, Height: height}
		err = getDB().QueryRowContext(r.Context(),
			`INSERT INTO organization_logos (organization_id, data, width, height, updated_by, updated_at)
			 VALUES ($1, $2, $3, $4, $5, NOW())
			 ON CONFLICT (organization_id) DO UPDATE SET data = EXCLUDED.data, width = EXCLUDED.width,
				height = EXCLUDED.height, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
			 RETURNING updated_at`,
			currentOrganizationID(r), normalized, width, height, updatedBy).Scan(&logo.UpdatedAt)
		if err != nil {
			serverError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, logo)
	}
}

// DeleteOrganizationLogo: DELETE /api/organization/logo → 204, also when
// there was none. Admin.
func DeleteOrganizationLogo(getDB func() *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if _, err := getDB().ExecContext(r.Context(),
			`DELETE FROM organization_logos WHERE organization_id = $1`, currentOrganizationID(r)); err != nil {
			serverError(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// organizationLogoInfo reads the size and date of the organization's logo,
// nil when it has none.
func organizationLogoInfo(ctx context.Context, db *sql.DB, organizationID int) (*models.OrganizationLogo, error) {
	var logo models.OrganizationLogo
	err := db.QueryRowContext(ctx,
		`SELECT width, height, updated_at FROM organization_logos WHERE organization_id = $1`, organizationID).
		Scan(&logo.Width, &logo.Height, &logo.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &logo, nil
}
