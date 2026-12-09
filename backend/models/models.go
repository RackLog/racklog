package models

import "time"

// Organization is a club, gym or company. All gear belongs to one.
type Organization struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
	// Color is a "#rrggbb" seed for the app's theme, or empty for the default.
	Color string `json:"color"`
}

// User is a person who can sign in.
type User struct {
	ID              int    `json:"id"`
	Email           string `json:"email"`
	Name            string `json:"name"`
	IsInstanceAdmin bool   `json:"is_instance_admin"`
	// IsUserManager may manage users and platform invitations in the admin
	// area, but not the settings of the installation.
	IsUserManager bool `json:"is_user_manager"`
}

// UserOrganization is an organization as seen by one of its members.
type UserOrganization struct {
	ID    int    `json:"id"`
	Name  string `json:"name"`
	Role  string `json:"role"`
	Color string `json:"color"`
}

// OrgStats are the key numbers of an organization. "Overdue" and "due soon"
// only count active gear; see handlers/stats.go for the exact rules.
type OrgStats struct {
	Active    int `json:"active"`
	Inactive  int `json:"inactive"`
	Overdue   int `json:"overdue"`
	DueSoon   int `json:"due_soon"`
	Checks30d int `json:"checks_30d"`
	Members   int `json:"members"`
}

// OrganizationOverview is one entry of a user's overview across all their
// organizations.
type OrganizationOverview struct {
	UserOrganization
	Stats OrgStats `json:"stats"`
}

// OrganizationDetail is the dashboard of one organization.
type OrganizationDetail struct {
	ID           int           `json:"id"`
	Name         string        `json:"name"`
	Color        string        `json:"color"`
	CreatedAt    time.Time     `json:"created_at"`
	Role         string        `json:"role"`
	Stats        OrgStats      `json:"stats"`
	RecentChecks []RecentCheck `json:"recent_checks"`
	// Logo is the logo of the PDF reports, nil when there is none.
	Logo *OrganizationLogo `json:"logo"`
}

// OrganizationLogo describes the logo an organization prints in the header
// of its PDF reports; GET /organization/logo has the image itself, a PNG.
type OrganizationLogo struct {
	// Width and Height are in pixels.
	Width     int       `json:"width"`
	Height    int       `json:"height"`
	UpdatedAt time.Time `json:"updated_at"`
}

// RecentCheck is an inspection as listed on the organization dashboard.
type RecentCheck struct {
	ID         int       `json:"id"`
	Date       time.Time `json:"date"`
	Result     string    `json:"result"`
	MaterialID int       `json:"material_id"`
	// MaterialName is the gear's alt_name, or its tag when it has none.
	MaterialName  string `json:"material_name"`
	TagID         string `json:"tag_id"`
	CheckedByName string `json:"checked_by_name"`
	// Repair marks a passed inspection that documents a repair.
	Repair bool `json:"repair,omitempty"`
}

// Member is a user as seen by the admins of an organization.
type Member struct {
	UserID   int       `json:"user_id"`
	Name     string    `json:"name"`
	Email    string    `json:"email"`
	Role     string    `json:"role"`
	JoinedAt time.Time `json:"joined_at"`
}

// Invitation lets someone join an organization with a given role.
type Invitation struct {
	ID        int       `json:"id"`
	Role      string    `json:"role"`
	Email     string    `json:"email"`
	CreatedAt time.Time `json:"created_at"`
	ExpiresAt time.Time `json:"expires_at"`
	// Token is only set in the response that creates the invitation.
	Token string `json:"token,omitempty"`
}

// MaterialType is a kind of gear in an organization, usually one product
// model. Everything but the name is optional.
type MaterialType struct {
	ID                int    `json:"id"`
	Name              string `json:"name"`
	CheckIntervalDays *int   `json:"check_interval_days,omitempty"`
	OrganizationID    int    `json:"organization_id"`

	Manufacturer string `json:"manufacturer"`
	Model        string `json:"model"`
	PartNumber   string `json:"part_number"`
	// Category is one of catalog.Categories, or empty.
	Category string `json:"category"`
	// Standards the product is certified to, separated by commas.
	Standards string `json:"standards"`
	// Material is textile, metal, mixed or empty.
	Material string `json:"material"`
	// LifespanYears counts from LifespanFrom. Nil for no limit.
	LifespanYears *int `json:"lifespan_years,omitempty"`
	// LifespanFrom is "production" when the lifespan counts from the
	// production month of the gear, "first_use" when from its first use.
	LifespanFrom string   `json:"lifespan_from"`
	WeightG      *float64 `json:"weight_g,omitempty"`
	// StrengthKN is the minimum breaking strength.
	StrengthKN *float64 `json:"strength_kn,omitempty"`
	// MaxLoadKG is the highest rated user weight or working load.
	MaxLoadKG  *float64 `json:"max_load_kg,omitempty"`
	ManualURL  string   `json:"manual_url"`
	ProductURL string   `json:"product_url"`
	// CatalogKey names the public catalog entry this type was copied from.
	CatalogKey string `json:"catalog_key"`
	// Parts are the spare parts of the type, in the order they are listed.
	// Never nil in responses: an empty list for a type without parts.
	Parts []MaterialTypePart `json:"parts"`
}

// MaterialTypePart is a spare part that can be replaced on gear of a type.
type MaterialTypePart struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
	// LifespanYears counts from the production month of the part. Nil for
	// no limit of its own.
	LifespanYears *int `json:"lifespan_years,omitempty"`
}

type Material struct {
	ID             int       `json:"id"`
	UUID           string    `json:"uuid"`
	TagID          string    `json:"tag_id" validate:"omitempty,min=5,max=40"`
	AltName        string    `json:"alt_name" validate:"max=100"`
	MaterialTypeID int       `json:"material_type_id" validate:"required"`
	CreatedAt      time.Time `json:"created_at" validate:"required"`
	Active         bool      `json:"active"`
	Info           string    `json:"info" validate:"max=500"`
	ProductionDate string    `json:"production_date" validate:"omitempty,len=7,alphanum"`
	OrganizationID int       `json:"organization_id"`
}

type Check struct {
	ID             int       `json:"id"`
	Date           time.Time `json:"date" validate:"required"`
	Result         string    `json:"result" validate:"required,oneof=Passed Discarded"`
	MaterialID     int       `json:"id_material" validate:"required"`
	OrganizationID int       `json:"organization_id"`
	// CheckedByName is the inspector. Empty for old and imported checks.
	CheckedByName string `json:"checked_by_name,omitempty"`
	// Note is what the inspector wrote down, e.g. what was repaired.
	Note string `json:"note,omitempty"`
	// Repair marks a passed inspection that documents a repair.
	Repair bool `json:"repair,omitempty"`
	// ClientID is the ID the client chose for the inspection, if any. It
	// ties a photo that waited on the device to its inspection.
	ClientID string `json:"client_id,omitempty"`
	// Parts names the spare parts replaced in a repair, as they were called
	// when it was recorded, in the order of the type's list. Empty otherwise.
	Parts []string `json:"parts,omitempty"`
	// ReplacedParts are the same parts with their IDs and production months.
	ReplacedParts []ReplacedPart `json:"replaced_parts,omitempty"`
	// SignOff is the newest signed sign-off that covers this inspection;
	// nil when none does. Unsigned sign-offs are not shown here.
	SignOff *CheckSignOff `json:"sign_off,omitempty"`
}

// ReplacedPart is a spare part replaced in a repair.
type ReplacedPart struct {
	// PartID is the part of the type; nil when the part was removed from
	// its type since, or the repair kept it by its name only.
	PartID *int `json:"part_id,omitempty"`
	// Name is what the part was called when the repair was recorded.
	Name string `json:"name"`
	// ProductionDate is the production month of the new part, "2006-01",
	// or empty when it was not recorded.
	ProductionDate string `json:"production_date,omitempty"`
}

// CheckSignOff tells who signed off an inspection, and when.
type CheckSignOff struct {
	ID                  int       `json:"id"`
	SignedAt            time.Time `json:"signed_at"`
	SignerName          string    `json:"signer_name"`
	SignerQualification string    `json:"signer_qualification,omitempty"`
	SignerCompany       string    `json:"signer_company,omitempty"`
}

// Signature is a signature drawn on a screen: strokes of points in a box
// 1000 wide and 400 high, x to the right and y down. Each stroke is a flat
// list x0, y0, x1, y1, … of integers. The API refuses a signature without
// a stroke of at least two points, more than 200 strokes, more than 10000
// points in all, an odd-length stroke or a point outside the box.
type Signature struct {
	Strokes [][]int `json:"strokes"`
}

// SignOff is a confirmation of a set of inspections: the latest inspection
// of each piece of gear in a date range, optionally limited to some types
// and collections, like the "Geprüft" table of the PDF report. The set is
// copied when the sign-off is prepared (see SignOffItem).
type SignOff struct {
	ID    int    `json:"id"`
	Title string `json:"title"`
	// StartDate and EndDate are days, "2006-01-02"; both are included.
	StartDate string `json:"start_date"`
	EndDate   string `json:"end_date"`
	// TypeNames and CollectionNames are the names of the chosen material
	// types and collections when it was prepared; empty for all.
	TypeNames       []string  `json:"type_names"`
	CollectionNames []string  `json:"collection_names"`
	ItemCount       int       `json:"item_count"`
	CreatedByName   string    `json:"created_by_name"`
	CreatedAt       time.Time `json:"created_at"`
	// ExpiresAt is when the link stops working, if it was not used.
	ExpiresAt time.Time `json:"expires_at"`
	// SignedAt is nil until it is signed; the Signer fields are empty until then.
	SignedAt            *time.Time `json:"signed_at,omitempty"`
	SignerName          string     `json:"signer_name,omitempty"`
	SignerQualification string     `json:"signer_qualification,omitempty"`
	SignerCompany       string     `json:"signer_company,omitempty"`
	SignerPlace         string     `json:"signer_place,omitempty"`
	// SignedByMember is true when a member signed with their account,
	// false for a signature through the link.
	SignedByMember bool `json:"signed_by_member,omitempty"`
	// Token is only set in the response that creates the sign-off. The
	// link is "#/abnahme/<token>".
	Token string `json:"token,omitempty"`
}

// SignOffItem is one inspection a sign-off covers, as it was when the
// sign-off was prepared.
type SignOffItem struct {
	// CheckID and MaterialID are nil once the inspection or the gear was
	// deleted, and always nil in the public lookup.
	CheckID       *int      `json:"check_id,omitempty"`
	MaterialID    *int      `json:"material_id,omitempty"`
	TagID         string    `json:"tag_id"`
	AltName       string    `json:"alt_name"`
	MaterialType  string    `json:"material_type"`
	CheckDate     time.Time `json:"check_date"`
	Result        string    `json:"result"` // "Passed" or "Discarded"
	Repair        bool      `json:"repair,omitempty"`
	CheckedByName string    `json:"checked_by_name,omitempty"`
}

// SignOffDetail is a sign-off with what it covers and, once signed, the
// signature.
type SignOffDetail struct {
	SignOff
	Items     []SignOffItem `json:"items"`
	Signature *Signature    `json:"signature,omitempty"`
}

// SignOffLookup is what the holder of a sign-off link sees before signing,
// without signing in.
type SignOffLookup struct {
	OrganizationName string        `json:"organization_name"`
	Title            string        `json:"title"`
	StartDate        string        `json:"start_date"`
	EndDate          string        `json:"end_date"`
	TypeNames        []string      `json:"type_names"`
	CollectionNames  []string      `json:"collection_names"`
	CreatedByName    string        `json:"created_by_name"`
	ExpiresAt        time.Time     `json:"expires_at"`
	Items            []SignOffItem `json:"items"`
}

type MaterialSummary struct {
	ID int `json:"id"`
	// UUID identifies the gear for good. TagID is the tag currently on it
	// and is empty for gear without a tag.
	UUID  string `json:"uuid"`
	TagID string `json:"tag_id"`
	// SerialNumber is the manufacturer's serial number, empty if unknown.
	// A scan that matches no tag finds the one piece with this number.
	SerialNumber     string     `json:"serial_number"`
	AltName          string     `json:"alt_name"`
	MaterialTypeID   int        `json:"material_type_id"`
	MaterialTypeName string     `json:"material_type_name"`
	CreatedAt        time.Time  `json:"created_at"`
	Active           bool       `json:"active"`
	LastCheckDate    *time.Time `json:"last_check_date,omitempty"`
	IsOverdue        bool       `json:"is_overdue"`
	Info             string     `json:"info"`
	ProductionDate   string     `json:"production_date"`
	// FirstUseDate is the day the gear was first used, "2006-01-02", or
	// empty when unknown.
	FirstUseDate   string `json:"first_use_date"`
	OrganizationID int    `json:"organization_id"`
	HasLinks       bool   `json:"has_links"`
	GroupID        *int   `json:"group_id,omitempty"`
	// CollectionID is the collection the gear is in, nil for none.
	CollectionID   *int   `json:"collection_id,omitempty"`
	CollectionName string `json:"collection_name,omitempty"`
}

type MaterialDetail struct {
	MaterialSummary
	Checks          []Check          `json:"checks"`
	LinkedMaterials []LinkedMaterial `json:"linked_materials"`
	GroupID         *int             `json:"group_id,omitempty"`
}

type MaterialLink struct {
	ID             int       `json:"id"`
	MaterialID1    int       `json:"material_id_1"`
	MaterialID2    int       `json:"material_id_2"`
	LinkType       string    `json:"link_type"`
	GroupName      *string   `json:"group_name,omitempty"`
	CreatedAt      time.Time `json:"created_at"`
	OrganizationID int       `json:"organization_id"`
}

type LinkedMaterial struct {
	ID int `json:"id"`
	// UUID identifies the gear for good. TagID is the tag currently on it
	// and is empty for gear without a tag.
	UUID             string     `json:"uuid"`
	TagID            string     `json:"tag_id"`
	AltName          string     `json:"alt_name"`
	MaterialTypeName string     `json:"material_type_name"`
	Active           bool       `json:"active"`
	LastCheckDate    *time.Time `json:"last_check_date,omitempty"`
	IsOverdue        bool       `json:"is_overdue"`
	LinkType         string     `json:"link_type"`
	GroupName        *string    `json:"group_name,omitempty"`
	GroupID          int        `json:"group_id"`
}

type MaterialGroup struct {
	ID             int       `json:"id"`
	Name           string    `json:"name" validate:"required,min=2,max=100"`
	CreatedAt      time.Time `json:"created_at"`
	OrganizationID int       `json:"organization_id"`
}

type MaterialGroupMember struct {
	ID             int       `json:"id"`
	MaterialID     int       `json:"material_id"`
	GroupID        int       `json:"group_id"`
	JoinedAt       time.Time `json:"joined_at"`
	OrganizationID int       `json:"organization_id"`
}

// Collection is an area the gear of an organization is split into, e.g. a
// high ropes course. A piece of gear is in at most one.
type Collection struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
	// Color is "#rrggbb" or empty.
	Color          string    `json:"color"`
	Position       int       `json:"position"`
	CreatedAt      time.Time `json:"created_at"`
	OrganizationID int       `json:"organization_id"`
	// MaterialCount counts the gear in it, active or not.
	MaterialCount int `json:"material_count"`
}

// CheckPhoto describes the photo of an inspection. The image itself is
// served by GET /api/photos/{id}.
type CheckPhoto struct {
	ID          int       `json:"id"`
	CheckID     int       `json:"check_id"`
	ContentType string    `json:"content_type"`
	SizeBytes   int       `json:"size_bytes"`
	CreatedAt   time.Time `json:"created_at"`
}

// --- instance admin area ---------------------------------------------------

// Admin levels as /me reports them in "admin_level".
const (
	AdminLevelNone  = ""
	AdminLevelUsers = "users" // is_user_manager
	AdminLevelFull  = "full"  // is_instance_admin
)

// AdminUser is a user as the admin area lists them.
type AdminUser struct {
	ID                     int        `json:"id"`
	Email                  string     `json:"email"`
	Name                   string     `json:"name"`
	CreatedAt              time.Time  `json:"created_at"`
	LastLoginAt            *time.Time `json:"last_login_at,omitempty"`
	DisabledAt             *time.Time `json:"disabled_at,omitempty"`
	IsInstanceAdmin        bool       `json:"is_instance_admin"`
	IsUserManager          bool       `json:"is_user_manager"`
	CanCreateOrganizations bool       `json:"can_create_organizations"`
	// MaxOrganizations limits the organizations the user owns. Nil for no limit.
	MaxOrganizations   *int `json:"max_organizations"`
	Organizations      int  `json:"organizations"`
	OwnedOrganizations int  `json:"owned_organizations"`
	// HighestRole is the user's highest role in any organization, or empty.
	HighestRole string `json:"highest_role"`
}

// UserRights are the instance-wide rights of a user, set as a whole.
type UserRights struct {
	IsInstanceAdmin        bool `json:"is_instance_admin"`
	IsUserManager          bool `json:"is_user_manager"`
	CanCreateOrganizations bool `json:"can_create_organizations"`
	MaxOrganizations       *int `json:"max_organizations"`
}

// PlatformInvitation lets one person register without joining an organization.
type PlatformInvitation struct {
	ID                     int        `json:"id"`
	CanCreateOrganizations bool       `json:"can_create_organizations"`
	Email                  string     `json:"email"`
	Note                   string     `json:"note"`
	CreatedByName          string     `json:"created_by_name"`
	CreatedAt              time.Time  `json:"created_at"`
	ExpiresAt              time.Time  `json:"expires_at"`
	RedeemedByName         string     `json:"redeemed_by_name"`
	RedeemedAt             *time.Time `json:"redeemed_at,omitempty"`
	RevokedAt              *time.Time `json:"revoked_at,omitempty"`
	// Status is "open", "redeemed", "revoked" or "expired".
	Status string `json:"status"`
	// Token is only set in the response that creates the invitation.
	Token string `json:"token,omitempty"`
}

// PlatformInvitationInfo is what the public lookup of a platform invitation tells.
type PlatformInvitationInfo struct {
	Email                  string    `json:"email"`
	CanCreateOrganizations bool      `json:"can_create_organizations"`
	ExpiresAt              time.Time `json:"expires_at"`
}

// PasswordLink is a one-time link to set a new password.
type PasswordLink struct {
	Token     string    `json:"token"`
	ExpiresAt time.Time `json:"expires_at"`
}

// PasswordResetInfo is what the public lookup of a password link tells.
type PasswordResetInfo struct {
	Email string `json:"email"`
	Name  string `json:"name"`
}

// AdminOrganization is an organization as the admin area lists it: key
// numbers only, never gear or inspections.
type AdminOrganization struct {
	ID         int        `json:"id"`
	Name       string     `json:"name"`
	Color      string     `json:"color"`
	CreatedAt  time.Time  `json:"created_at"`
	OwnerNames []string   `json:"owner_names"`
	Members    int        `json:"members"`
	ActiveGear int        `json:"active_gear"`
	Overdue    int        `json:"overdue"`
	LastCheck  *time.Time `json:"last_check_at,omitempty"`
}

// AdminEvent is one entry of the admin log. Action is one of the
// AdminAction constants.
type AdminEvent struct {
	ID                   int            `json:"id"`
	CreatedAt            time.Time      `json:"created_at"`
	ActorID              *int           `json:"actor_id,omitempty"`
	ActorName            string         `json:"actor_name"`
	Action               string         `json:"action"`
	TargetUserID         *int           `json:"target_user_id,omitempty"`
	TargetOrganizationID *int           `json:"target_organization_id,omitempty"`
	TargetName           string         `json:"target_name"`
	Details              map[string]any `json:"details"`
}

// Actions in the admin log.
const (
	AdminActionUserRights         = "user.rights"
	AdminActionUserDisable        = "user.disable"
	AdminActionUserEnable         = "user.enable"
	AdminActionUserDelete         = "user.delete"
	AdminActionUserLogout         = "user.logout"
	AdminActionUserPasswordLink   = "user.password_link"
	AdminActionInvitationCreate   = "platform_invitation.create"
	AdminActionInvitationRevoke   = "platform_invitation.revoke"
	AdminActionInvitationRedeem   = "platform_invitation.redeem"
	AdminActionOrganizationDelete = "organization.delete"
	AdminActionOrganizationOwner  = "organization.owner"
	AdminActionSettingsUpdate     = "settings.update"
)

// Who may create organizations, see InstanceSettings.OrganizationCreation.
const (
	OrganizationCreationEveryone  = "everyone"
	OrganizationCreationPermitted = "permitted"
	OrganizationCreationAdmins    = "admins"
)

// InstanceSettings can be changed at runtime in the admin area.
type InstanceSettings struct {
	RegistrationOpen bool `json:"registration_open"`
	// RegistrationLockedByEnv is true when ALLOW_REGISTRATION is set in the
	// environment. It then decides registration_open, which cannot be changed.
	RegistrationLockedByEnv bool `json:"registration_locked_by_env"`
	// OrganizationCreation is "everyone", "permitted" (users with
	// can_create_organizations) or "admins" (instance admins only).
	OrganizationCreation          string `json:"organization_creation"`
	DefaultCanCreateOrganizations bool   `json:"default_can_create_organizations"`
	DefaultMaxOrganizations       *int   `json:"default_max_organizations"`
	// Notice is shown to every signed-in user as a banner. Empty for none.
	Notice string `json:"notice"`
	// Imprint is the legal notice (Impressum) of whoever runs the
	// installation. Public, also without signing in. Empty for none.
	Imprint string `json:"imprint"`
}

// InstanceCounts are totals across the installation.
type InstanceCounts struct {
	Users         int `json:"users"`
	Organizations int `json:"organizations"`
	Gear          int `json:"gear"`
	Checks        int `json:"checks"`
}

// WeekCount is the number of inspections in the week starting on Week (a Monday, "YYYY-MM-DD").
type WeekCount struct {
	Week  string `json:"week"`
	Count int    `json:"count"`
}

// NamedOrganization is an organization in a list of the overview.
type NamedOrganization struct {
	ID        int        `json:"id"`
	Name      string     `json:"name"`
	Checks30d int        `json:"checks_30d,omitempty"`
	LastCheck *time.Time `json:"last_check_at,omitempty"`
}

// NamedUser is a user in a list of the overview.
type NamedUser struct {
	ID    int    `json:"id"`
	Name  string `json:"name"`
	Email string `json:"email"`
}

// InstanceSystem describes the running server.
type InstanceSystem struct {
	Version       string     `json:"version"`
	DatabaseBytes int64      `json:"database_bytes"`
	LastBackupAt  *time.Time `json:"last_backup_at,omitempty"`
}

// InstanceOverview is the start page of the admin area.
type InstanceOverview struct {
	Totals        InstanceCounts `json:"totals"`
	Last30Days    InstanceCounts `json:"last_30_days"`
	ChecksPerWeek []WeekCount    `json:"checks_per_week"`
	// MostActive are the organizations with the most inspections in 30 days.
	MostActive               []NamedOrganization `json:"most_active"`
	WithoutOwner             []NamedOrganization `json:"without_owner"`
	Inactive                 []NamedOrganization `json:"inactive"`
	UsersWithoutOrganization []NamedUser         `json:"users_without_organization"`
	OpenInvitations          int                 `json:"open_invitations"`
	System                   InstanceSystem      `json:"system"`
}
