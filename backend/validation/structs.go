package validation

import "github.com/RackLog/racklog/backend/models"

// LoginRequest defines the shape of the login request body
type LoginRequest struct {
	Email    string `json:"email" validate:"required"`
	Password string `json:"password" validate:"required"`
}

// RegisterRequest creates a user. With an invitation token the user joins
// that organization. With a platform invitation token the user registers
// without an organization (organization_name is then optional and ignored
// when empty). Otherwise a new organization is created for them.
type RegisterRequest struct {
	Email            string `json:"email" validate:"required,email,max=254"`
	Name             string `json:"name" validate:"required,min=2,max=100"`
	Password         string `json:"password" validate:"required,min=8,max=72"`
	OrganizationName string `json:"organization_name" validate:"omitempty,min=2,max=100"`
	InvitationToken  string `json:"invitation_token"`
	// PlatformInvitationToken is the token of a link from the admin area,
	// see instance_invitations. It allows registering while registration
	// is closed, exactly once.
	PlatformInvitationToken string `json:"platform_invitation_token"`
}

// OrganizationRequest creates or updates an organization. Color is checked
// with IsColor; nil leaves it unchanged on update.
type OrganizationRequest struct {
	Name  string  `json:"name" validate:"required,min=2,max=100"`
	Color *string `json:"color"`
}

// DeleteOrganizationRequest must repeat the organization's name exactly, so
// an organization is not deleted by accident.
type DeleteOrganizationRequest struct {
	ConfirmName string `json:"confirm_name" validate:"required"`
}

type UpdateProfileRequest struct {
	Name string `json:"name" validate:"required,min=2,max=100"`
}

type ChangePasswordRequest struct {
	CurrentPassword string `json:"current_password" validate:"required"`
	NewPassword     string `json:"new_password" validate:"required,min=8,max=72"`
}

type UpdateMemberRequest struct {
	Role string `json:"role" validate:"required,oneof=owner admin inspector viewer"`
}

type CreateInvitationRequest struct {
	Role  string `json:"role" validate:"required,oneof=admin inspector viewer"`
	Email string `json:"email" validate:"omitempty,email,max=254"`
}

type AcceptInvitationRequest struct {
	Token string `json:"token" validate:"required"`
}

// CreateSignOffRequest prepares a sign-off of the latest inspection of each
// piece in the range, like the "Geprüft" table of the PDF report.
type CreateSignOffRequest struct {
	// Title defaults to "PSA-Prüfbericht".
	Title string `json:"title" validate:"max=80"`
	// StartDate and EndDate are days, "2006-01-02"; both are included.
	StartDate string `json:"start_date" validate:"required"`
	EndDate   string `json:"end_date" validate:"required"`
	// TypeIDs and CollectionIDs limit the set; empty for all.
	TypeIDs       []int `json:"type_ids"`
	CollectionIDs []int `json:"collection_ids"`
}

// SignOffSignRequest signs a sign-off, through its link or as a member.
type SignOffSignRequest struct {
	// Token is the link's token; only for the public route.
	Token string `json:"token,omitempty"`
	// Name is required through the link. A member may leave it empty for
	// the name of their account.
	Name          string           `json:"name" validate:"max=100"`
	Qualification string           `json:"qualification" validate:"max=100"`
	Company       string           `json:"company" validate:"max=100"`
	Place         string           `json:"place" validate:"max=100"`
	Signature     models.Signature `json:"signature"`
}

// MaterialTypeRequest creates or replaces a material type. Only the name is
// required; the rest describes the product and is usually copied from the
// public catalog.
type MaterialTypeRequest struct {
	Name              string `json:"name" validate:"required,min=2,max=100"`
	CheckIntervalDays *int   `json:"check_interval_days" validate:"omitempty,min=1"`
	Manufacturer      string `json:"manufacturer" validate:"max=100"`
	Model             string `json:"model" validate:"max=100"`
	PartNumber        string `json:"part_number" validate:"max=100"`
	Category          string `json:"category" validate:"omitempty,oneof=harness helmet lanyard fall_arrester rope sling connector descender ascender belay_device auto_belay pulley anchor rescue via_ferrata other"`
	Standards         string `json:"standards" validate:"max=300"`
	Material          string `json:"material" validate:"omitempty,oneof=textile metal mixed"`
	LifespanYears     *int   `json:"lifespan_years" validate:"omitempty,min=1,max=100"`
	// LifespanFrom is "production" or "first_use". Absent or empty: a new
	// type counts from production, an edited one keeps what it has.
	LifespanFrom *string  `json:"lifespan_from" validate:"omitempty,oneof=production first_use"`
	WeightG      *float64 `json:"weight_g" validate:"omitempty,gt=0"`
	StrengthKN   *float64 `json:"strength_kn" validate:"omitempty,gt=0"`
	MaxLoadKG    *float64 `json:"max_load_kg" validate:"omitempty,gt=0"`
	ManualURL    string   `json:"manual_url" validate:"omitempty,url,max=500"`
	ProductURL   string   `json:"product_url" validate:"omitempty,url,max=500"`
	// CatalogKey names the catalog entry this type was copied from.
	CatalogKey string `json:"catalog_key" validate:"max=200"`
	// Parts replaces the spare parts of the type. Absent (nil): the parts
	// stay as they are. An empty list removes them all.
	Parts []MaterialTypePartRequest `json:"parts" validate:"omitempty,max=50,dive"`
}

// MaterialTypePartRequest is one spare part in MaterialTypeRequest.Parts, in
// the order the parts are listed.
type MaterialTypePartRequest struct {
	// ID of a part the type already has, to keep or rename it; 0 for a new one.
	ID   int    `json:"id" validate:"min=0"`
	Name string `json:"name" validate:"required,max=100"`
	// LifespanYears of the part, counted from its production month. 0 for
	// none. Absent: none for a new part, and a part with an ID keeps its own.
	LifespanYears *int `json:"lifespan_years" validate:"omitempty,min=0,max=100"`
}

type CreateMaterialRequest struct {
	// TagID is what a scan of the gear's tag returns. Gear may have no tag.
	TagID string `json:"tag_id" validate:"omitempty,min=5,max=100"`
	// SerialNumber is the manufacturer's serial number, empty if unknown.
	SerialNumber   string `json:"serial_number" validate:"max=100"`
	AltName        string `json:"alt_name" validate:"max=100"`
	MaterialTypeID int    `json:"material_type_id" validate:"required"`
	Info           string `json:"info" validate:"max=500"`
	ProductionDate string `json:"production_date" validate:"omitempty,len=7"`
	// FirstUseDate is the day the gear was first used, "2006-01-02", empty
	// if unknown. Checked by the handler.
	FirstUseDate       string `json:"first_use_date"`
	InitialCheckDate   string `json:"initial_check_date"` // Flexible format
	InitialCheckResult string `json:"initial_check_result" validate:"omitempty,oneof=Passed Discarded"`
	// CollectionID puts the gear into a collection of the organization; 0 for none.
	CollectionID int `json:"collection_id" validate:"min=0"`
}

type UpdateMaterialRequest struct {
	// TagID is left alone when absent, removed when empty and swapped otherwise.
	TagID *string `json:"tag_id" validate:"omitempty,max=100"`
	// SerialNumber is left alone when absent, so clients that do not know
	// the field yet keep it, and removed when empty.
	SerialNumber   *string `json:"serial_number" validate:"omitempty,max=100"`
	AltName        string  `json:"alt_name" validate:"max=100"`
	MaterialTypeID int     `json:"material_type_id" validate:"required"`
	Info           string  `json:"info" validate:"max=500"`
	ProductionDate string  `json:"production_date" validate:"omitempty,len=7"`
	// FirstUseDate is left alone when absent, so clients that do not know
	// the field yet keep it, and removed when empty. Checked by the handler.
	FirstUseDate *string `json:"first_use_date"`
	// CollectionID is left alone when absent, 0 takes the gear out of its
	// collection, anything else moves it into that collection.
	CollectionID *int `json:"collection_id" validate:"omitempty,min=0"`
}

// SetMaterialTagRequest puts another tag on a material.
type SetMaterialTagRequest struct {
	TagID string `json:"tag_id" validate:"required,max=100"`
}

type ToggleMaterialActiveRequest struct {
	Active bool `json:"active"`
}

type AddCheckRequest struct {
	Date   string `json:"date"` // Flexible format
	Result string `json:"result" validate:"required,oneof=Passed Discarded"`
	// Note is what the inspector wrote down. A repair needs one, unless it
	// names at least one replaced part.
	Note string `json:"note"`
	// Repair records a repair: a passed inspection that also brings gear
	// that was discarded or deactivated back into use.
	Repair bool `json:"repair"`
	// Parts are the IDs of the spare parts of the gear's type replaced in a
	// repair. Only with Repair. A repair with at least one part needs no note.
	Parts []int `json:"parts"`
	// PartNames are the names of Parts, index by index, as the client knew
	// them. A part that no longer belongs to the gear's type, because it was
	// removed or the gear changed its type while the inspection waited on a
	// device, is then kept by its name. Optional; without it such a part is
	// refused as before.
	PartNames []string `json:"part_names"`
	// PartProductionDates are the production months of the new parts,
	// "2006-01", index by index with Parts; empty for one not recorded.
	// Optional.
	PartProductionDates []string `json:"part_production_dates"`
	// ClientID makes the request safe to repeat: a second request with the
	// same ID answers with the inspection the first one created.
	ClientID string `json:"client_id" validate:"omitempty,uuid"`
	// SentAt is the client's clock when it sent the request, see
	// handlers.checkTime.
	SentAt string `json:"sent_at"`
}

// ScanCheckRequest records an inspection for the gear that carries a tag.
type ScanCheckRequest struct {
	// TagID is the scanned code. A manufacturer's code, which finds gear by
	// the serial number in it, may be longer than a tag ID.
	TagID    string `json:"tag_id" validate:"required,max=300"`
	Date     string `json:"date"` // Flexible format
	Result   string `json:"result" validate:"required,oneof=Passed Discarded"`
	ClientID string `json:"client_id" validate:"required,uuid"`
	// SentAt is the client's clock when it sent the request, see
	// handlers.checkTime.
	SentAt string `json:"sent_at"`
}

type BulkUpdateMaterialsRequest struct {
	UUIDs          []string `json:"uuids" validate:"required,min=1,dive,uuid"`
	MaterialTypeID int      `json:"material_type_id,omitempty"`
	Info           string   `json:"info,omitempty"`
	ProductionDate string   `json:"production_date,omitempty"`
	// CollectionID is left alone when absent, 0 takes the gear out of its
	// collection, anything else moves it into that collection.
	CollectionID *int `json:"collection_id,omitempty" validate:"omitempty,min=0"`
}

type CreateMaterialLinkRequest struct {
	MaterialID2 int     `json:"material_id_2" validate:"required"`
	LinkType    string  `json:"link_type" validate:"required,oneof=group related paired set"`
	GroupName   *string `json:"group_name,omitempty" validate:"omitempty,max=100"`
}

type UpdateMaterialLinkRequest struct {
	LinkType  string  `json:"link_type" validate:"required,oneof=group related paired set"`
	GroupName *string `json:"group_name,omitempty" validate:"omitempty,max=100"`
}

type CreateMaterialGroupRequest struct {
	Name string `json:"name" validate:"required,min=2,max=100"`
}

type UpdateMaterialGroupRequest struct {
	Name string `json:"name" validate:"required,min=2,max=100"`
}

type AddMaterialToGroupRequest struct {
	GroupID int `json:"group_id" validate:"required"`
}

type RemoveMaterialFromGroupRequest struct {
	GroupID int `json:"group_id" validate:"required"`
}

type MergeMaterialGroupsRequest struct {
	SourceGroupID int `json:"source_group_id" validate:"required"`
	TargetGroupID int `json:"target_group_id" validate:"required"`
}
