package models

import "time"

// Organization is a club, gym or company. All gear belongs to one.
type Organization struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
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
	ID   int    `json:"id"`
	Name string `json:"name"`
	Role string `json:"role"`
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

type MaterialType struct {
	ID                int    `json:"id"`
	Name              string `json:"name" validate:"required,min=2,max=100"`
	CheckIntervalDays *int   `json:"check_interval_days,omitempty" validate:"omitempty,min=1"`
	OrganizationID    int    `json:"organization_id"`
}

type Material struct {
	ID             int       `json:"id"`
	UUID           string    `json:"uuid" validate:"required,alphanum,len=14"`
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
}

type MaterialSummary struct {
	ID               int        `json:"id"`
	UUID             string     `json:"uuid"`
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
	ID               int        `json:"id"`
	UUID             string     `json:"uuid"`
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
