package main

// Tests of the instance admin area, platform invitations, password links and
// the rules for creating organizations.

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/RackLog/racklog/backend/handlers"
	"github.com/RackLog/racklog/backend/models"
	"github.com/lib/pq"
)

// meOf returns /me of the user.
type meResponse struct {
	User                  models.User               `json:"user"`
	Organizations         []models.UserOrganization `json:"organizations"`
	CanCreateOrganization bool                      `json:"can_create_organization"`
	AdminLevel            string                    `json:"admin_level"`
	InstanceNotice        string                    `json:"instance_notice"`
	HasImprint            bool                      `json:"has_imprint"`
}

func meOf(t *testing.T, token string) meResponse {
	t.Helper()
	var me meResponse
	wantStatus(t, "get /me", http.StatusOK, callAs(t, token, 0, http.MethodGet, "/me", nil, &me))
	return me
}

// newUser registers a user with an organization of their own.
func newUser(t *testing.T, prefix string) (token string, userID, organization int, email string) {
	t.Helper()
	email = uniqueEmail(prefix)
	token, organization = mustRegister(email, prefix+" organization")
	return token, meOf(t, token).User.ID, organization, email
}

// setFlags sets the admin flags of a user directly in the database.
func setFlags(t *testing.T, userID int, admin, manager bool) {
	t.Helper()
	if _, err := testDB.Exec(`UPDATE users SET is_instance_admin = $1, is_user_manager = $2 WHERE id = $3`, admin, manager, userID); err != nil {
		t.Fatal(err)
	}
}

// newAdmin registers a user and makes them a full instance admin.
func newAdmin(t *testing.T, prefix string) (token string, userID int) {
	t.Helper()
	token, userID, _, _ = newUser(t, prefix)
	setFlags(t, userID, true, false)
	return token, userID
}

// keepSettings restores the instance settings after the test.
func keepSettings(t *testing.T) {
	t.Helper()
	var open, defaultCan bool
	var creation, notice, imprint string
	var max sql.NullInt64
	// Make sure the row exists.
	send(http.MethodGet, "/config", "", 0, nil)
	testDB.Exec(`INSERT INTO instance_settings (id, registration_open, organization_creation) VALUES (1, TRUE, 'everyone') ON CONFLICT DO NOTHING`)
	err := testDB.QueryRow(`SELECT registration_open, organization_creation, default_can_create_organizations, default_max_organizations, notice, imprint FROM instance_settings WHERE id = 1`).
		Scan(&open, &creation, &defaultCan, &max, &notice, &imprint)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		testDB.Exec(`UPDATE instance_settings SET registration_open = $1, organization_creation = $2, default_can_create_organizations = $3,
			default_max_organizations = $4, notice = $5, imprint = $6 WHERE id = 1`, open, creation, defaultCan, max, notice, imprint)
	})
}

func setCreation(t *testing.T, mode string) {
	t.Helper()
	if _, err := testDB.Exec(`UPDATE instance_settings SET organization_creation = $1 WHERE id = 1`, mode); err != nil {
		t.Fatal(err)
	}
}

// withEnv sets an environment variable for the test and reloads the config.
func withEnv(t *testing.T, key, value string) {
	t.Helper()
	old, had := os.LookupEnv(key)
	os.Setenv(key, value)
	handlers.LoadConfig()
	t.Cleanup(func() {
		if had {
			os.Setenv(key, old)
		} else {
			os.Unsetenv(key)
		}
		handlers.LoadConfig()
	})
}

// closeRegistration makes registration depend on the settings and closes it.
func closeRegistration(t *testing.T) {
	t.Helper()
	keepSettings(t)
	withEnv(t, "ALLOW_REGISTRATION", "")
	testDB.Exec(`UPDATE instance_settings SET registration_open = FALSE WHERE id = 1`)
}

var userRoutes = []struct{ method, path string }{
	{http.MethodGet, "/admin/overview"},
	{http.MethodGet, "/admin/users"},
	{http.MethodPut, "/admin/users/1/rights"},
	{http.MethodPost, "/admin/users/1/password-link"},
	{http.MethodPost, "/admin/users/1/logout"},
	{http.MethodPost, "/admin/users/1/disable"},
	{http.MethodPost, "/admin/users/1/enable"},
	{http.MethodGet, "/admin/platform-invitations"},
	{http.MethodPost, "/admin/platform-invitations"},
	{http.MethodDelete, "/admin/platform-invitations/1"},
	{http.MethodGet, "/admin/organizations"},
	{http.MethodGet, "/admin/events"},
}

var fullRoutes = []struct{ method, path string }{
	{http.MethodDelete, "/admin/users/1"},
	{http.MethodPut, "/admin/organizations/1/owner"},
	{http.MethodDelete, "/admin/organizations/1"},
	{http.MethodGet, "/admin/settings"},
	{http.MethodPut, "/admin/settings"},
}

func TestAdminRoutesRefuseUsersWithoutTheFlag(t *testing.T) {
	// An owner of an organization, but not an admin of the installation.
	ownerToken, ownerID, organization, _ := newUser(t, "not-admin")
	setFlags(t, ownerID, false, false)
	for _, route := range append(slices.Clone(userRoutes), fullRoutes...) {
		what := route.method + " " + route.path
		wantStatus(t, what+" without login", http.StatusUnauthorized, send(route.method, route.path, "", 0, map[string]any{}).Code)
		wantStatus(t, what+" as owner", http.StatusForbidden, send(route.method, route.path, ownerToken, 0, map[string]any{}).Code)
		wantStatus(t, what+" with organization header", http.StatusForbidden, send(route.method, route.path, ownerToken, organization, map[string]any{}).Code)
	}

	// User managers have no business with the full routes.
	setFlags(t, ownerID, false, true)
	for _, route := range fullRoutes {
		wantStatus(t, route.method+" "+route.path+" as user manager", http.StatusForbidden,
			send(route.method, route.path, ownerToken, 0, map[string]any{}).Code)
	}
	wantStatus(t, "user list as user manager", http.StatusOK, send(http.MethodGet, "/admin/users", ownerToken, 0, nil).Code)
}

func TestRevokedAdminRightTakesEffectAtOnce(t *testing.T) {
	token, userID := newAdmin(t, "revoked")
	wantStatus(t, "as admin", http.StatusOK, send(http.MethodGet, "/admin/users", token, 0, nil).Code)
	if me := meOf(t, token); me.AdminLevel != models.AdminLevelFull || !me.User.IsInstanceAdmin {
		t.Errorf("/me of an admin: %+v", me)
	}
	setFlags(t, userID, false, false)
	wantStatus(t, "same token after the right is gone", http.StatusForbidden, send(http.MethodGet, "/admin/users", token, 0, nil).Code)
	if me := meOf(t, token); me.AdminLevel != models.AdminLevelNone {
		t.Errorf("admin_level after revoking: %q", me.AdminLevel)
	}
}

func TestLastInstanceAdminStays(t *testing.T) {
	token, userID := newAdmin(t, "last-admin")

	// Make this the only active admin for the test.
	var others []int64
	rows, err := testDB.Query(`SELECT id FROM users WHERE is_instance_admin AND id <> $1`, userID)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		others = append(others, id)
	}
	rows.Close()
	testDB.Exec(`UPDATE users SET is_instance_admin = FALSE WHERE id = ANY($1)`, pq.Array(others))
	t.Cleanup(func() { testDB.Exec(`UPDATE users SET is_instance_admin = TRUE WHERE id = ANY($1)`, pq.Array(others)) })

	self := fmt.Sprintf("/admin/users/%d", userID)
	drop := map[string]any{"is_instance_admin": false, "can_create_organizations": true}
	wantStatus(t, "own rights without confirm_self", http.StatusBadRequest, send(http.MethodPut, self+"/rights", token, 0, drop).Code)
	drop["confirm_self"] = true
	wantStatus(t, "last admin drops the right", http.StatusConflict, send(http.MethodPut, self+"/rights", token, 0, drop).Code)
	wantStatus(t, "last admin disables themselves", http.StatusConflict, send(http.MethodPost, self+"/disable", token, 0, nil).Code)
	wantStatus(t, "last admin deletes themselves", http.StatusConflict, send(http.MethodDelete, self, token, 0, nil).Code)
	if !meOf(t, token).User.IsInstanceAdmin {
		t.Fatal("the last admin lost the right")
	}

	// With a second admin the first one may step down.
	_, secondID := newAdmin(t, "second-admin")
	wantStatus(t, "drop the right with a second admin", http.StatusNoContent, send(http.MethodPut, self+"/rights", token, 0, drop).Code)
	wantStatus(t, "no admin area any more", http.StatusForbidden, send(http.MethodGet, "/admin/users", token, 0, nil).Code)
	setFlags(t, secondID, false, false)
	setFlags(t, userID, false, false)
}

func TestDeletingTheOnlyOwnerFails(t *testing.T) {
	adminToken, _ := newAdmin(t, "deleter")
	_, targetID, organization, targetEmail := newUser(t, "sole-owner")
	_, helperID, _, _ := newUser(t, "co-owner")

	path := fmt.Sprintf("/admin/users/%d", targetID)
	rec := send(http.MethodDelete, path, adminToken, 0, nil)
	wantStatus(t, "delete the only owner", http.StatusConflict, rec.Code)
	var conflict struct {
		Error         string `json:"error"`
		Organizations []struct {
			ID   int    `json:"id"`
			Name string `json:"name"`
		} `json:"organizations"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &conflict); err != nil || len(conflict.Organizations) != 1 || conflict.Organizations[0].ID != organization {
		t.Fatalf("conflict should name the organization %d: %s", organization, rec.Body.String())
	}

	wantStatus(t, "set a second owner", http.StatusNoContent,
		send(http.MethodPut, fmt.Sprintf("/admin/organizations/%d/owner", organization), adminToken, 0, map[string]int{"user_id": helperID}).Code)
	wantStatus(t, "delete with another owner", http.StatusNoContent, send(http.MethodDelete, path, adminToken, 0, nil).Code)
	if login(targetEmail, testPassword) != "" {
		t.Error("a deleted user can still sign in")
	}
	var role string
	if err := testDB.QueryRow(`SELECT role FROM memberships WHERE organization_id = $1 AND user_id = $2`, organization, helperID).Scan(&role); err != nil || role != handlers.RoleOwner {
		t.Errorf("the organization should keep its new owner, got %q %v", role, err)
	}

	var events []models.AdminEvent
	callAs(t, adminToken, 0, http.MethodGet, fmt.Sprintf("/admin/events?user_id=%d", targetID), nil, &events)
	if len(events) == 0 || events[0].Action != models.AdminActionUserDelete {
		t.Errorf("the deletion should be in the log: %+v", events)
	}
}

func TestCreateOrganizationRules(t *testing.T) {
	keepSettings(t)
	token, userID, _, _ := newUser(t, "creator")
	adminToken, _ := newAdmin(t, "creator-admin")
	create := func(who string, token string) int {
		return send(http.MethodPost, "/organizations", token, 0, map[string]string{"name": "Created by " + who}).Code
	}
	rights := func(can bool, max *int) {
		testDB.Exec(`UPDATE users SET can_create_organizations = $1, max_organizations = $2 WHERE id = $3`, can, max, userID)
	}

	setCreation(t, models.OrganizationCreationEveryone)
	rights(false, nil)
	wantStatus(t, "everyone, without the right", http.StatusCreated, create("everyone", token))

	setCreation(t, models.OrganizationCreationPermitted)
	wantStatus(t, "permitted, without the right", http.StatusForbidden, create("permitted", token))
	if meOf(t, token).CanCreateOrganization {
		t.Error("/me says the user may create organizations")
	}
	rights(true, nil)
	wantStatus(t, "permitted, with the right", http.StatusCreated, create("permitted", token))

	setCreation(t, models.OrganizationCreationAdmins)
	wantStatus(t, "admins, with the right", http.StatusForbidden, create("admins", token))
	wantStatus(t, "admins, as admin", http.StatusCreated, create("admin", adminToken))

	// The user owns three organizations now.
	for _, mode := range []string{models.OrganizationCreationEveryone, models.OrganizationCreationPermitted} {
		setCreation(t, mode)
		three := 3
		rights(true, &three)
		wantStatus(t, mode+", at the limit", http.StatusForbidden, create("limit", token))
		if meOf(t, token).CanCreateOrganization {
			t.Errorf("%s: /me says the user may create organizations beyond the limit", mode)
		}
		four := 4
		rights(true, &four)
		if !meOf(t, token).CanCreateOrganization {
			t.Errorf("%s: /me says the user may not create organizations below the limit", mode)
		}
	}
	setCreation(t, models.OrganizationCreationEveryone)
	wantStatus(t, "below the limit", http.StatusCreated, create("below limit", token))
	wantStatus(t, "at the limit again", http.StatusForbidden, create("limit again", token))
}

func TestDisabledUserCannotSignIn(t *testing.T) {
	adminToken, _ := newAdmin(t, "disabler")
	_, userID, organization, email := newUser(t, "disabled")
	accessToken, cookie := loginSession(t, email, testPassword)

	path := fmt.Sprintf("/admin/users/%d", userID)
	wantStatus(t, "disable", http.StatusNoContent, send(http.MethodPost, path+"/disable", adminToken, 0, nil).Code)

	rec := send(http.MethodPost, "/login", "", 0, map[string]string{"email": email, "password": testPassword})
	wantStatus(t, "login while disabled", http.StatusForbidden, rec.Code)
	if !strings.Contains(rec.Body.String(), "account disabled") {
		t.Errorf("login should say why: %q", rec.Body.String())
	}
	wantStatus(t, "refresh while disabled", http.StatusUnauthorized, sendWithCookie(http.MethodPost, "/refresh", "", cookie, nil).Code)
	wantStatus(t, "organization with a valid access token", http.StatusForbidden, send(http.MethodGet, "/material-types", accessToken, organization, nil).Code)

	wantStatus(t, "enable", http.StatusNoContent, send(http.MethodPost, path+"/enable", adminToken, 0, nil).Code)
	_, cookie = loginSession(t, email, testPassword)
	wantStatus(t, "refresh after enabling", http.StatusOK, sendWithCookie(http.MethodPost, "/refresh", "", cookie, nil).Code)

	// Signing out everywhere ends the session.
	wantStatus(t, "logout everywhere", http.StatusNoContent, send(http.MethodPost, path+"/logout", adminToken, 0, nil).Code)
	wantStatus(t, "refresh after logout everywhere", http.StatusUnauthorized, sendWithCookie(http.MethodPost, "/refresh", "", cookie, nil).Code)

	var users []models.AdminUser
	callAs(t, adminToken, 0, http.MethodGet, "/admin/users?q="+email, nil, &users)
	if len(users) != 1 || users[0].ID != userID || users[0].LastLoginAt == nil || users[0].HighestRole != handlers.RoleOwner || users[0].OwnedOrganizations != 1 {
		t.Errorf("user list: %+v", users)
	}
}

func TestAdminOrganizationListHasNoGear(t *testing.T) {
	adminToken, _ := newAdmin(t, "org-lister")
	mt := createType(t, "Admin list type", 365)
	createMaterial(t, "ADMIN-LIST-0001", mt.ID, "2020-01-01")

	rec := send(http.MethodGet, "/admin/organizations", adminToken, 0, nil)
	wantStatus(t, "organization list", http.StatusOK, rec.Code)
	var raw []map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatal(err)
	}
	allowed := []string{"id", "name", "color", "created_at", "owner_names", "members", "active_gear", "overdue", "last_check_at"}
	found := false
	for _, o := range raw {
		for key := range o {
			if !slices.Contains(allowed, key) {
				t.Errorf("organization list has field %q", key)
			}
		}
		if int(o["id"].(float64)) == testOrganization {
			found = true
			if o["active_gear"].(float64) < 1 || o["overdue"].(float64) < 1 {
				t.Errorf("key numbers of the test organization: %+v", o)
			}
		}
	}
	if !found {
		t.Error("the test organization is not in the list")
	}
	if strings.Contains(rec.Body.String(), "ADMIN-LIST-0001") {
		t.Error("the organization list gives out gear")
	}
}

func TestPasswordLinkWorksOnce(t *testing.T) {
	adminToken, _ := newAdmin(t, "password-admin")
	_, userID, _, email := newUser(t, "forgetful")
	_, cookie := loginSession(t, email, testPassword)

	var link models.PasswordLink
	wantStatus(t, "create password link", http.StatusCreated,
		callAs(t, adminToken, 0, http.MethodPost, fmt.Sprintf("/admin/users/%d/password-link", userID), nil, &link))
	if link.Token == "" || link.ExpiresAt.Before(time.Now().Add(23*time.Hour)) {
		t.Fatalf("password link: %+v", link)
	}
	var stored int
	testDB.QueryRow(`SELECT COUNT(*) FROM password_resets WHERE token_hash = $1`, link.Token).Scan(&stored)
	if stored != 0 {
		t.Error("the token is stored in plain text")
	}

	var info models.PasswordResetInfo
	wantStatus(t, "lookup", http.StatusOK, callAs(t, "", 0, http.MethodGet, "/password-reset/lookup?token="+link.Token, nil, &info))
	if info.Email != email {
		t.Errorf("lookup tells %+v", info)
	}
	wantStatus(t, "unknown link", http.StatusNotFound, send(http.MethodGet, "/password-reset/lookup?token=nope", "", 0, nil).Code)

	reset := map[string]string{"token": link.Token, "password": "new-password-1"}
	wantStatus(t, "reset", http.StatusNoContent, send(http.MethodPost, "/password-reset", "", 0, reset).Code)
	if login(email, "new-password-1") == "" {
		t.Error("the new password does not work")
	}
	wantStatus(t, "old session after reset", http.StatusUnauthorized, sendWithCookie(http.MethodPost, "/refresh", "", cookie, nil).Code)
	reset["password"] = "new-password-2"
	wantStatus(t, "reset twice", http.StatusGone, send(http.MethodPost, "/password-reset", "", 0, reset).Code)
	wantStatus(t, "lookup after use", http.StatusGone, send(http.MethodGet, "/password-reset/lookup?token="+link.Token, "", 0, nil).Code)

	// A link runs out.
	callAs(t, adminToken, 0, http.MethodPost, fmt.Sprintf("/admin/users/%d/password-link", userID), nil, &link)
	testDB.Exec(`UPDATE password_resets SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_id = $1 AND used_at IS NULL`, userID)
	wantStatus(t, "expired link", http.StatusGone, send(http.MethodPost, "/password-reset", "", 0, reset).Code)
}

func createPlatformInvitation(t *testing.T, adminToken string, canCreate bool) models.PlatformInvitation {
	t.Helper()
	var inv models.PlatformInvitation
	wantStatus(t, "create platform invitation", http.StatusCreated, callAs(t, adminToken, 0, http.MethodPost, "/admin/platform-invitations",
		map[string]any{"can_create_organizations": canCreate, "note": "Test invitation", "email": "Guest@Racklog.test"}, &inv))
	if inv.Token == "" || inv.Status != "open" || inv.Email != "guest@racklog.test" {
		t.Fatalf("new platform invitation: %+v", inv)
	}
	return inv
}

func registerWithPlatformInvitation(token, organization string) (*meResponse, int) {
	email := uniqueEmail("platform")
	createdEmails = append(createdEmails, email)
	body := map[string]string{"email": email, "name": "Platform guest", "password": testPassword, "platform_invitation_token": token}
	if organization != "" {
		body["organization_name"] = organization
	}
	rec := send(http.MethodPost, "/register", "", 0, body)
	if rec.Code != http.StatusCreated {
		return nil, rec.Code
	}
	var me meResponse
	json.Unmarshal(send(http.MethodGet, "/me", tokenFrom(rec), 0, nil).Body.Bytes(), &me)
	return &me, rec.Code
}

func TestPlatformInvitations(t *testing.T) {
	adminToken, _ := newAdmin(t, "inviter")
	existingToken, _, _, _ := newUser(t, "existing")
	testDB.Exec(`UPDATE users SET can_create_organizations = FALSE WHERE id = $1`, meOf(t, existingToken).User.ID)
	closeRegistration(t)
	setCreation(t, models.OrganizationCreationPermitted)
	testDB.Exec(`UPDATE instance_settings SET default_can_create_organizations = FALSE, default_max_organizations = NULL WHERE id = 1`)

	var config map[string]bool
	callAs(t, "", 0, http.MethodGet, "/config", nil, &config)
	if config["registration_enabled"] {
		t.Error("/config says registration is open")
	}
	open := map[string]string{"email": uniqueEmail("closed"), "name": "Nobody", "password": testPassword}
	wantStatus(t, "register without invitation", http.StatusForbidden, send(http.MethodPost, "/register", "", 0, open).Code)

	// Without the right: a user without organization.
	plain := createPlatformInvitation(t, adminToken, false)
	var info models.PlatformInvitationInfo
	wantStatus(t, "lookup", http.StatusOK, callAs(t, "", 0, http.MethodGet, "/platform-invitations/lookup?token="+plain.Token, nil, &info))
	if info.CanCreateOrganizations || info.Email != "guest@racklog.test" {
		t.Errorf("lookup: %+v", info)
	}
	me, code := registerWithPlatformInvitation(plain.Token, "")
	wantStatus(t, "register with platform invitation", http.StatusCreated, code)
	if len(me.Organizations) != 0 || me.CanCreateOrganization {
		t.Errorf("user of a plain invitation: %+v", me)
	}
	_, code = registerWithPlatformInvitation(plain.Token, "")
	wantStatus(t, "register twice with one invitation", http.StatusGone, code)
	wantStatus(t, "lookup of a used invitation", http.StatusGone, send(http.MethodGet, "/platform-invitations/lookup?token="+plain.Token, "", 0, nil).Code)
	wantStatus(t, "lookup of an unknown invitation", http.StatusNotFound, send(http.MethodGet, "/platform-invitations/lookup?token=nope", "", 0, nil).Code)
	_, code = registerWithPlatformInvitation(plain.Token+"x", "")
	wantStatus(t, "register with an unknown invitation", http.StatusNotFound, code)

	// Without the right no organization at registration either.
	other := createPlatformInvitation(t, adminToken, false)
	_, code = registerWithPlatformInvitation(other.Token, "Not allowed")
	wantStatus(t, "organization without the right", http.StatusForbidden, code)

	// With the right: may create organizations, also right at registration.
	right := createPlatformInvitation(t, adminToken, true)
	me, code = registerWithPlatformInvitation(right.Token, "Platform organization")
	wantStatus(t, "register with the right", http.StatusCreated, code)
	if len(me.Organizations) != 1 || !me.CanCreateOrganization {
		t.Errorf("user of an invitation with the right: %+v", me)
	}

	// Revoked and expired invitations fail.
	revoked := createPlatformInvitation(t, adminToken, true)
	wantStatus(t, "revoke", http.StatusNoContent, send(http.MethodDelete, fmt.Sprintf("/admin/platform-invitations/%d", revoked.ID), adminToken, 0, nil).Code)
	wantStatus(t, "revoke twice", http.StatusConflict, send(http.MethodDelete, fmt.Sprintf("/admin/platform-invitations/%d", revoked.ID), adminToken, 0, nil).Code)
	_, code = registerWithPlatformInvitation(revoked.Token, "")
	wantStatus(t, "register with a revoked invitation", http.StatusGone, code)
	expired := createPlatformInvitation(t, adminToken, true)
	testDB.Exec(`UPDATE instance_invitations SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, expired.ID)
	_, code = registerWithPlatformInvitation(expired.Token, "")
	wantStatus(t, "register with an expired invitation", http.StatusGone, code)

	// A signed-in user: a link without the right does nothing and stays valid.
	unused := createPlatformInvitation(t, adminToken, false)
	var accepted map[string]bool
	wantStatus(t, "accept without the right", http.StatusOK,
		callAs(t, existingToken, 0, http.MethodPost, "/platform-invitations/accept", map[string]string{"token": unused.Token}, &accepted))
	if accepted["can_create_organizations"] {
		t.Error("a link without the right gave the right")
	}
	wantStatus(t, "still valid", http.StatusOK, send(http.MethodGet, "/platform-invitations/lookup?token="+unused.Token, "", 0, nil).Code)
	withRight := createPlatformInvitation(t, adminToken, true)
	wantStatus(t, "accept with the right", http.StatusOK,
		callAs(t, existingToken, 0, http.MethodPost, "/platform-invitations/accept", map[string]string{"token": withRight.Token}, &accepted))
	if !accepted["can_create_organizations"] || !meOf(t, existingToken).CanCreateOrganization {
		t.Error("a link with the right did not give it")
	}
	wantStatus(t, "accept a used link", http.StatusGone,
		send(http.MethodPost, "/platform-invitations/accept", existingToken, 0, map[string]string{"token": withRight.Token}).Code)

	var list []models.PlatformInvitation
	callAs(t, adminToken, 0, http.MethodGet, "/admin/platform-invitations", nil, &list)
	statuses := map[int]string{}
	for _, inv := range list {
		statuses[inv.ID] = inv.Status
		if inv.Token != "" {
			t.Error("the list gives out tokens")
		}
	}
	want := map[int]string{plain.ID: "redeemed", revoked.ID: "revoked", expired.ID: "expired", unused.ID: "open", withRight.ID: "redeemed"}
	for id, status := range want {
		if statuses[id] != status {
			t.Errorf("invitation %d: want %s, got %s", id, status, statuses[id])
		}
	}
}

func TestUserManagerLevel(t *testing.T) {
	managerToken, managerID, _, _ := newUser(t, "manager")
	setFlags(t, managerID, false, true)
	_, adminID := newAdmin(t, "managed-admin")
	_, userID, _, _ := newUser(t, "managed")

	if level := meOf(t, managerToken).AdminLevel; level != models.AdminLevelUsers {
		t.Errorf("admin_level of a user manager: %q", level)
	}
	rights := fmt.Sprintf("/admin/users/%d/rights", userID)
	wantStatus(t, "give the right to create organizations", http.StatusNoContent,
		send(http.MethodPut, rights, managerToken, 0, map[string]any{"can_create_organizations": true}).Code)
	wantStatus(t, "make an admin", http.StatusForbidden,
		send(http.MethodPut, rights, managerToken, 0, map[string]any{"is_instance_admin": true}).Code)
	wantStatus(t, "make a user manager", http.StatusForbidden,
		send(http.MethodPut, rights, managerToken, 0, map[string]any{"is_user_manager": true}).Code)
	wantStatus(t, "password link for an admin", http.StatusForbidden,
		send(http.MethodPost, fmt.Sprintf("/admin/users/%d/password-link", adminID), managerToken, 0, nil).Code)
	wantStatus(t, "disable an admin", http.StatusForbidden,
		send(http.MethodPost, fmt.Sprintf("/admin/users/%d/disable", adminID), managerToken, 0, nil).Code)
	wantStatus(t, "invite to the platform", http.StatusCreated,
		send(http.MethodPost, "/admin/platform-invitations", managerToken, 0, map[string]any{"expires_in_days": 1}).Code)
	wantStatus(t, "invalid duration", http.StatusBadRequest,
		send(http.MethodPost, "/admin/platform-invitations", managerToken, 0, map[string]any{"expires_in_days": 91}).Code)
	setFlags(t, adminID, false, false)
}

func TestInstanceSettings(t *testing.T) {
	keepSettings(t)
	adminToken, _ := newAdmin(t, "settings-admin")
	userToken, _, _, _ := newUser(t, "settings-user")

	settings := map[string]any{
		"registration_open": false, "organization_creation": "permitted",
		"default_can_create_organizations": true, "default_max_organizations": 2, "notice": " Maintenance on Friday ",
	}
	var got models.InstanceSettings
	// ALLOW_REGISTRATION=true from TestMain decides.
	wantStatus(t, "update while locked", http.StatusOK, callAs(t, adminToken, 0, http.MethodPut, "/admin/settings", settings, &got))
	if !got.RegistrationOpen || !got.RegistrationLockedByEnv || got.OrganizationCreation != "permitted" ||
		got.DefaultMaxOrganizations == nil || *got.DefaultMaxOrganizations != 2 || got.Notice != "Maintenance on Friday" {
		t.Errorf("settings while locked: %+v", got)
	}
	if notice := meOf(t, userToken).InstanceNotice; notice != "Maintenance on Friday" {
		t.Errorf("notice in /me: %q", notice)
	}

	// New users get the defaults.
	email := uniqueEmail("defaults")
	createdEmails = append(createdEmails, email)
	rec := send(http.MethodPost, "/register", "", 0, map[string]string{"email": email, "name": "Defaults", "password": testPassword})
	wantStatus(t, "register without organization", http.StatusCreated, rec.Code)
	var users []models.AdminUser
	callAs(t, adminToken, 0, http.MethodGet, "/admin/users?q="+email, nil, &users)
	if len(users) != 1 || !users[0].CanCreateOrganizations || users[0].MaxOrganizations == nil || *users[0].MaxOrganizations != 2 {
		t.Errorf("defaults of a new user: %+v", users)
	}

	withEnv(t, "ALLOW_REGISTRATION", "")
	wantStatus(t, "update unlocked", http.StatusOK, callAs(t, adminToken, 0, http.MethodPut, "/admin/settings", settings, &got))
	if got.RegistrationOpen || got.RegistrationLockedByEnv {
		t.Errorf("settings unlocked: %+v", got)
	}
	var config map[string]bool
	callAs(t, "", 0, http.MethodGet, "/config", nil, &config)
	if config["registration_enabled"] {
		t.Error("/config ignores the setting")
	}
	settings["organization_creation"] = "nobody"
	wantStatus(t, "invalid mode", http.StatusBadRequest, send(http.MethodPut, "/admin/settings", adminToken, 0, settings).Code)

	var events []models.AdminEvent
	callAs(t, adminToken, 0, http.MethodGet, "/admin/events?limit=1", nil, &events)
	if len(events) != 1 || events[0].Action != models.AdminActionSettingsUpdate {
		t.Errorf("settings change in the log: %+v", events)
	}
}

// The Impressum is set in the admin area and readable without signing in.
func TestImprint(t *testing.T) {
	keepSettings(t)
	adminToken, _ := newAdmin(t, "imprint-admin")
	userToken, _, _, _ := newUser(t, "imprint-user")
	settings := map[string]any{"organization_creation": "permitted", "imprint": ""}

	var public map[string]string
	wantStatus(t, "save without imprint", http.StatusOK, callAs(t, adminToken, 0, http.MethodPut, "/admin/settings", settings, nil))
	wantStatus(t, "empty imprint", http.StatusOK, callAs(t, "", 0, http.MethodGet, "/imprint", nil, &public))
	if public["imprint"] != "" || meOf(t, userToken).HasImprint {
		t.Errorf("imprint without text: %v, has_imprint %v", public, meOf(t, userToken).HasImprint)
	}

	settings["imprint"] = "  Alpenverein Sektion Test\nMusterweg 1\n12345 Musterstadt  "
	var got models.InstanceSettings
	wantStatus(t, "save imprint", http.StatusOK, callAs(t, adminToken, 0, http.MethodPut, "/admin/settings", settings, &got))
	want := "Alpenverein Sektion Test\nMusterweg 1\n12345 Musterstadt"
	if got.Imprint != want {
		t.Errorf("saved imprint: %q", got.Imprint)
	}
	wantStatus(t, "public imprint", http.StatusOK, callAs(t, "", 0, http.MethodGet, "/imprint", nil, &public))
	if public["imprint"] != want {
		t.Errorf("public imprint: %q", public["imprint"])
	}
	if !meOf(t, userToken).HasImprint {
		t.Error("/me does not report the imprint")
	}

	// Only full instance admins change it.
	wantStatus(t, "imprint by a user", http.StatusForbidden, send(http.MethodPut, "/admin/settings", userToken, 0, settings).Code)
	settings["imprint"] = strings.Repeat("x", 5001)
	wantStatus(t, "imprint too long", http.StatusBadRequest, send(http.MethodPut, "/admin/settings", adminToken, 0, settings).Code)
}

func TestAdminOverviewAndOrganizationDelete(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "racklog_backup_1.sql.gz"), []byte("x"), 0o600)
	withEnv(t, "BACKUP_DIR_IN_APP", dir)
	withEnv(t, "RACKLOG_VERSION", "1.2.3")
	adminToken, _ := newAdmin(t, "overview-admin")

	var o models.InstanceOverview
	wantStatus(t, "overview", http.StatusOK, callAs(t, adminToken, 0, http.MethodGet, "/admin/overview", nil, &o))
	if o.Totals.Users < 1 || o.Totals.Organizations < 1 || len(o.ChecksPerWeek) != 26 || o.System.Version != "1.2.3" ||
		o.System.LastBackupAt == nil || o.System.DatabaseBytes <= 0 {
		t.Errorf("overview: %+v", o)
	}

	_, _, organization, _ := newUser(t, "doomed")
	path := fmt.Sprintf("/admin/organizations/%d", organization)
	wantStatus(t, "delete with the wrong name", http.StatusBadRequest, send(http.MethodDelete, path, adminToken, 0, map[string]string{"confirm_name": "wrong"}).Code)
	wantStatus(t, "delete", http.StatusNoContent, send(http.MethodDelete, path, adminToken, 0, map[string]string{"confirm_name": "doomed organization"}).Code)
	wantStatus(t, "delete again", http.StatusNotFound, send(http.MethodDelete, path, adminToken, 0, map[string]string{"confirm_name": "doomed organization"}).Code)

	var events []models.AdminEvent
	callAs(t, adminToken, 0, http.MethodGet, fmt.Sprintf("/admin/events?organization_id=%d", organization), nil, &events)
	if len(events) != 1 || events[0].Action != models.AdminActionOrganizationDelete || events[0].TargetName != "doomed organization" {
		t.Errorf("deletion in the log: %+v", events)
	}
}
