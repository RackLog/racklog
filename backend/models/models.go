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
	// LifespanYears counts from the date of manufacture. Nil for no limit.
	LifespanYears *int     `json:"lifespan_years,omitempty"`
	WeightG       *float64 `json:"weight_g,omitempty"`
	// StrengthKN is the minimum breaking strength.
	StrengthKN *float64 `json:"strength_kn,omitempty"`
	// MaxLoadKG is the highest rated user weight or working load.
	MaxLoadKG  *float64 `json:"max_load_kg,omitempty"`
	ManualURL  string   `json:"manual_url"`
	ProductURL string   `json:"product_url"`
	// CatalogKey names the public catalog entry this type was copied from.
	CatalogKey string `json:"catalog_key"`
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
}

type MaterialSummary struct {
	ID int `json:"id"`
	// UUID identifies the gear for good. TagID is the tag currently on it
	// and is empty for gear without a tag.
	UUID             string     `json:"uuid"`
	TagID            string     `json:"tag_id"`
	AltName          string     `json:"alt_name"`
	MaterialTypeID   int        `json:"material_type_id"`
	MaterialTypeName string     `json:"material_type_name"`
	CreatedAt        time.Time  `json:"created_at"`
	Active           bool       `json:"active"`
	LastCheckDate    *time.Time `json:"last_check_date,omitempty"`
	IsOverdue        bool       `json:"is_overdue"`
	Info             string     `json:"info"`
	ProductionDate   string     `json:"production_date"`
	OrganizationID   int        `json:"organization_id"`
	HasLinks         bool       `json:"has_links"`
	GroupID          *int       `json:"group_id,omitempty"`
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
