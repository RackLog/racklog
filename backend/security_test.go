package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/RackLog/racklog/backend/handlers"
)

// sendFrom is send for a request without a login, coming from the given
// client address.
func sendFrom(address, method, path string, body any) *httptest.ResponseRecorder {
	var payload bytes.Buffer
	if body != nil {
		json.NewEncoder(&payload).Encode(body)
	}
	req := httptest.NewRequest(method, "/api"+path, &payload)
	req.RemoteAddr = address + ":4711"
	rec := httptest.NewRecorder()
	testRouter.ServeHTTP(rec, req)
	return rec
}

func TestForeignMaterialTypeIsRefused(t *testing.T) {
	own := createType(t, "Own type for foreign test", 365)
	material := createMaterial(t, "FOREIGN-TYPE-0001", own.ID, "")

	strangerToken, strangerOrganization := mustRegister(uniqueEmail("type-stranger"), "Type stranger organization")
	var foreign struct {
		ID int `json:"id"`
	}
	wantStatus(t, "create foreign type", http.StatusOK, callAs(t, strangerToken, strangerOrganization, http.MethodPost, "/material-types",
		map[string]any{"name": "Secret foreign type"}, &foreign))

	rec := send(http.MethodPost, "/materials", testToken, testOrganization, map[string]any{"tag_id": "FOREIGN-TYPE-0002", "material_type_id": foreign.ID})
	wantStatus(t, "create material with a foreign type", http.StatusBadRequest, rec.Code)

	path := fmt.Sprintf("/materials/%d", material.ID)
	wantStatus(t, "update material to a foreign type", http.StatusBadRequest,
		call(t, http.MethodPut, path, map[string]any{"material_type_id": foreign.ID}, nil))
	wantStatus(t, "bulk update to a foreign type", http.StatusBadRequest,
		call(t, http.MethodPost, "/materials/bulk-update", map[string]any{"uuids": []string{material.UUID}, "material_type_id": foreign.ID}, nil))

	if got := getMaterial(t, material.ID); got.MaterialTypeID != own.ID {
		t.Errorf("the material type changed to %d", got.MaterialTypeID)
	}
	wantStatus(t, "update material to an own type", http.StatusOK,
		call(t, http.MethodPut, path, map[string]any{"material_type_id": own.ID}, nil))
}

func TestDatabaseErrorsStayInTheLog(t *testing.T) {
	createType(t, "Twice the same type", 365)
	rec := send(http.MethodPost, "/material-types", testToken, testOrganization, map[string]any{"name": "Twice the same type"})
	wantStatus(t, "second type of the same name", http.StatusConflict, rec.Code)
	for _, detail := range []string{"pq:", "constraint", "material_type"} {
		if strings.Contains(rec.Body.String(), detail) {
			t.Errorf("the answer names database details: %q", rec.Body.String())
		}
	}
}

func TestRefreshExtendsTheSession(t *testing.T) {
	email := uniqueEmail("sliding")
	mustRegister(email, "Sliding organization")
	_, cookie := loginSession(t, email, testPassword)

	expiry := func() (expires time.Time) {
		t.Helper()
		err := testDB.QueryRow(`SELECT MAX(s.expires_at) FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = $1`, email).Scan(&expires)
		if err != nil {
			t.Fatal(err)
		}
		return expires
	}
	setExpiry := func(interval string) {
		t.Helper()
		_, err := testDB.Exec(`UPDATE sessions SET expires_at = NOW() + $1::interval WHERE user_id = (SELECT id FROM users WHERE email = $2)`, interval, email)
		if err != nil {
			t.Fatal(err)
		}
	}

	// A session that would end within the hour lives on when it is used.
	setExpiry("1 hour")
	rec := sendWithCookie(http.MethodPost, "/refresh", "", cookie, nil)
	wantStatus(t, "refresh", http.StatusOK, rec.Code)
	if left := time.Until(expiry()); left < 29*24*time.Hour {
		t.Errorf("the session was not extended, it ends in %s", left)
	}
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 || time.Until(cookies[0].Expires) < 29*24*time.Hour {
		t.Errorf("refresh should renew the cookie, got %+v", cookies)
	}

	// But not beyond a year after the login.
	if _, err := testDB.Exec(`UPDATE sessions SET created_at = NOW() - INTERVAL '364 days' WHERE user_id = (SELECT id FROM users WHERE email = $1)`, email); err != nil {
		t.Fatal(err)
	}
	wantStatus(t, "refresh near the end", http.StatusOK, sendWithCookie(http.MethodPost, "/refresh", "", cookie, nil).Code)
	if left := time.Until(expiry()); left > 25*time.Hour {
		t.Errorf("a session should end a year after the login, this one has %s left", left)
	}

	setExpiry("-1 minute")
	wantStatus(t, "refresh an expired session", http.StatusUnauthorized, sendWithCookie(http.MethodPost, "/refresh", "", cookie, nil).Code)
}

func TestLoginAttemptsAreLimited(t *testing.T) {
	handlers.RateLimitsEnabled = true
	defer func() { handlers.RateLimitsEnabled = false }()

	t.Run("per email address", func(t *testing.T) {
		email := uniqueEmail("guessed")
		mustRegister(email, "Guessed organization")
		_, cookie := loginSession(t, email, testPassword)

		attempt := func(n int, password string) int {
			// Every attempt from another address: this limit is not about those.
			return sendFrom(fmt.Sprintf("198.51.100.%d", n), http.MethodPost, "/login", map[string]string{"email": email, "password": password}).Code
		}
		for i := 1; i <= 10; i++ {
			wantStatus(t, fmt.Sprintf("wrong password %d", i), http.StatusUnauthorized, attempt(i, "wrong-password"))
		}
		wantStatus(t, "right password after too many wrong ones", http.StatusTooManyRequests, attempt(11, testPassword))

		// Resetting the password lets the user in again and ends old sessions.
		password, err := handlers.ResetPassword(testDB, strings.ToUpper(email))
		if err != nil {
			t.Fatal(err)
		}
		wantStatus(t, "old password after reset", http.StatusUnauthorized, attempt(12, testPassword))
		wantStatus(t, "new password after reset", http.StatusOK, attempt(13, password))
		wantStatus(t, "session from before the reset", http.StatusUnauthorized, sendWithCookie(http.MethodPost, "/refresh", "", cookie, nil).Code)

		if _, err := handlers.ResetPassword(testDB, "nobody@racklog.test"); err == nil {
			t.Error("resetting the password of an unknown user should fail")
		}
	})

	t.Run("per client address", func(t *testing.T) {
		lookup := func(address string) int {
			return sendFrom(address, http.MethodGet, "/invitations/lookup?token=guess", nil).Code
		}
		for i := 1; i <= 20; i++ {
			wantStatus(t, fmt.Sprintf("lookup %d", i), http.StatusNotFound, lookup("203.0.113.7"))
		}
		rec := sendFrom("203.0.113.7", http.MethodGet, "/invitations/lookup?token=guess", nil)
		wantStatus(t, "lookup 21", http.StatusTooManyRequests, rec.Code)
		if rec.Header().Get("Retry-After") == "" {
			t.Error("a refused request should say when to try again")
		}
		wantStatus(t, "lookup from another address", http.StatusNotFound, lookup("203.0.113.8"))
	})
}
