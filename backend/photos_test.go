package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/RackLog/racklog/backend/handlers"
	"github.com/RackLog/racklog/backend/models"
)

// samplePNG is a small valid image.
func samplePNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 4, 4))
	img.Set(1, 1, color.RGBA{R: 200, A: 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// uploadPhoto sends data as the multipart field "photo".
func uploadPhoto(token string, organization int, clientID string, data []byte) *httptest.ResponseRecorder {
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	part, _ := mw.CreateFormFile("photo", "photo.jpg")
	part.Write(data)
	mw.Close()
	req := httptest.NewRequest(http.MethodPost, "/api/checks/photo?client_id="+clientID, &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Organization-ID", strconv.Itoa(organization))
	rec := httptest.NewRecorder()
	testRouter.ServeHTTP(rec, req)
	return rec
}

func addClientCheck(t *testing.T, materialID int, clientID string) {
	t.Helper()
	check := map[string]any{"result": "Passed", "date": "2025-06-01T09:30:00Z", "client_id": clientID, "note": "ok"}
	wantStatus(t, "add check", http.StatusCreated, call(t, http.MethodPost, fmt.Sprintf("/materials/%d/checks", materialID), check, nil))
}

func materialPhotos(t *testing.T, materialID int) []models.CheckPhoto {
	t.Helper()
	var photos []models.CheckPhoto
	wantStatus(t, "list photos", http.StatusOK, call(t, http.MethodGet, fmt.Sprintf("/materials/%d/photos", materialID), nil, &photos))
	return photos
}

func TestCheckPhotos(t *testing.T) {
	mt := createType(t, "Photo type", 365)
	material := createMaterial(t, "PHOTO-0001", mt.ID, "2025-01-10")
	clientID := "5c2e8a10-4b7d-4e3a-9c1f-0a1b2c3d4e5f"
	img := samplePNG(t)

	// Before the inspection reached the server, the photo has nothing to belong to.
	wantStatus(t, "photo before check", http.StatusNotFound, uploadPhoto(testToken, testOrganization, clientID, img).Code)
	wantStatus(t, "malformed client_id", http.StatusBadRequest, uploadPhoto(testToken, testOrganization, "nope", img).Code)

	addClientCheck(t, material.ID, clientID)

	wantStatus(t, "not an image", http.StatusUnsupportedMediaType,
		uploadPhoto(testToken, testOrganization, clientID, []byte("plain text, not an image")).Code)
	tooLarge := append(append([]byte{}, img...), make([]byte, handlers.MaxPhotoBytes)...)
	wantStatus(t, "too large", http.StatusRequestEntityTooLarge, uploadPhoto(testToken, testOrganization, clientID, tooLarge).Code)

	rec := uploadPhoto(testToken, testOrganization, clientID, img)
	wantStatus(t, "upload", http.StatusCreated, rec.Code)
	var first models.CheckPhoto
	json.Unmarshal(rec.Body.Bytes(), &first)
	if first.ID == 0 || first.ContentType != "image/png" || first.SizeBytes != len(img) {
		t.Fatalf("unexpected photo %+v", first)
	}

	rec = uploadPhoto(testToken, testOrganization, clientID, img)
	wantStatus(t, "same photo again", http.StatusOK, rec.Code)
	var second models.CheckPhoto
	json.Unmarshal(rec.Body.Bytes(), &second)
	if second.ID != first.ID {
		t.Errorf("a repeated upload should name the same photo, got %d and %d", first.ID, second.ID)
	}

	photos := materialPhotos(t, material.ID)
	if len(photos) != 1 || photos[0].ID != first.ID {
		t.Fatalf("want the one photo, got %+v", photos)
	}

	got := send(http.MethodGet, fmt.Sprintf("/photos/%d", first.ID), testToken, testOrganization, nil)
	wantStatus(t, "get photo", http.StatusOK, got.Code)
	if got.Header().Get("Content-Type") != "image/png" || !bytes.Equal(got.Body.Bytes(), img) {
		t.Errorf("the photo should come back unchanged, got %q, %d bytes", got.Header().Get("Content-Type"), got.Body.Len())
	}

	// A viewer sees photos but cannot add or delete them.
	viewerToken, _ := joinAs(t, "viewer")
	wantStatus(t, "viewer reads", http.StatusOK, send(http.MethodGet, fmt.Sprintf("/photos/%d", first.ID), viewerToken, testOrganization, nil).Code)
	wantStatus(t, "viewer uploads", http.StatusForbidden, uploadPhoto(viewerToken, testOrganization, clientID, img).Code)
	wantStatus(t, "viewer deletes", http.StatusForbidden, send(http.MethodDelete, fmt.Sprintf("/photos/%d", first.ID), viewerToken, testOrganization, nil).Code)

	wantStatus(t, "delete", http.StatusNoContent, call(t, http.MethodDelete, fmt.Sprintf("/photos/%d", first.ID), nil, nil))
	wantStatus(t, "delete again", http.StatusNotFound, call(t, http.MethodDelete, fmt.Sprintf("/photos/%d", first.ID), nil, nil))
	if n := len(materialPhotos(t, material.ID)); n != 0 {
		t.Errorf("want no photos after the delete, got %d", n)
	}
}

func TestCheckPhotosAreIsolated(t *testing.T) {
	mt := createType(t, "Photo isolation type", 365)
	material := createMaterial(t, "PHOTO-ISO-1", mt.ID, "2025-01-10")
	clientID := "6d3f9b21-5c8e-4f4b-8d20-1b2c3d4e5f60"
	addClientCheck(t, material.ID, clientID)
	rec := uploadPhoto(testToken, testOrganization, clientID, samplePNG(t))
	wantStatus(t, "upload", http.StatusCreated, rec.Code)
	var photo models.CheckPhoto
	json.Unmarshal(rec.Body.Bytes(), &photo)

	email := uniqueEmail("photo-stranger")
	strangerToken, strangerOrg := mustRegister(email, "Photo stranger organization")

	wantStatus(t, "foreign check", http.StatusNotFound, uploadPhoto(strangerToken, strangerOrg, clientID, samplePNG(t)).Code)
	wantStatus(t, "foreign photo", http.StatusNotFound, send(http.MethodGet, fmt.Sprintf("/photos/%d", photo.ID), strangerToken, strangerOrg, nil).Code)
	wantStatus(t, "foreign delete", http.StatusNotFound, send(http.MethodDelete, fmt.Sprintf("/photos/%d", photo.ID), strangerToken, strangerOrg, nil).Code)
	wantStatus(t, "foreign material", http.StatusNotFound, send(http.MethodGet, fmt.Sprintf("/materials/%d/photos", material.ID), strangerToken, strangerOrg, nil).Code)
	if n := len(materialPhotos(t, material.ID)); n != 1 {
		t.Errorf("the photo should survive the foreign delete, got %d", n)
	}
}

func TestCheckPhotoGoesWithTheMaterial(t *testing.T) {
	mt := createType(t, "Photo cascade type", 365)
	material := createMaterial(t, "PHOTO-DEL-1", mt.ID, "2025-01-10")
	clientID := "7e4a0c32-6d9f-4a5c-9e31-2c3d4e5f6071"
	addClientCheck(t, material.ID, clientID)
	wantStatus(t, "upload", http.StatusCreated, uploadPhoto(testToken, testOrganization, clientID, samplePNG(t)).Code)

	wantStatus(t, "delete material", http.StatusOK, call(t, http.MethodDelete, fmt.Sprintf("/materials/%d", material.ID), nil, nil))
	var left int
	if err := testDB.QueryRow(`SELECT COUNT(*) FROM check_photos p JOIN checks c ON c.id = p.check_id WHERE c.client_id = $1`, clientID).Scan(&left); err != nil {
		t.Fatal(err)
	}
	var orphans int
	testDB.QueryRow(`SELECT COUNT(*) FROM check_photos WHERE check_id NOT IN (SELECT id FROM checks)`).Scan(&orphans)
	if left != 0 || orphans != 0 {
		t.Errorf("the photo should go with the material, %d left, %d orphans", left, orphans)
	}
}
