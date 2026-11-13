package validation

// LoginRequest defines the shape of the login request body
type LoginRequest struct {
	Username string `json:"username" validate:"required"`
	Password string `json:"password" validate:"required"`
}

type CreateMandateRequest struct {
	Name      string `json:"name" validate:"required,min=2,max=100"`
	IsDefault bool   `json:"is_default"`
}

type SetDefaultMandateRequest struct {
	ID int `json:"id" validate:"required"`
}

type CreateMaterialTypeRequest struct {
	Name              string `json:"name" validate:"required,min=2,max=100"`
	CheckIntervalDays *int   `json:"check_interval_days" validate:"omitempty,min=1"`
}

type UpdateMaterialTypeRequest struct {
	Name              string `json:"name" validate:"required,min=2,max=100"`
	CheckIntervalDays *int   `json:"check_interval_days" validate:"omitempty,min=1"`
}

type CreateMaterialRequest struct {
	UUID               string `json:"uuid" validate:"required,min=5,max=40"`
	AltName            string `json:"alt_name" validate:"max=100"`
	MaterialTypeID     int    `json:"material_type_id" validate:"required"`
	Info               string `json:"info" validate:"max=500"`
	ProductionDate     string `json:"production_date" validate:"omitempty,len=7"`
	InitialCheckDate   string `json:"initial_check_date"` // Flexible format
	InitialCheckResult string `json:"initial_check_result" validate:"omitempty,oneof=Passed Discarded"`
}

type UpdateMaterialRequest struct {
	UUID           string `json:"uuid" validate:"omitempty,min=5,max=40"`
	AltName        string `json:"alt_name" validate:"max=100"`
	MaterialTypeID int    `json:"material_type_id" validate:"required"`
	Info           string `json:"info" validate:"max=500"`
	ProductionDate string `json:"production_date" validate:"omitempty,len=7"`
}

type ToggleMaterialActiveRequest struct {
	Active bool `json:"active"`
}

type AddCheckRequest struct {
	Date   string `json:"date"` // Flexible format
	Result string `json:"result" validate:"required,oneof=Passed Discarded"`
}

type BulkUpdateMaterialsRequest struct {
	UUIDs          []string `json:"uuids" validate:"required,min=1"`
	MaterialTypeID int      `json:"material_type_id,omitempty"`
	Info           string   `json:"info,omitempty"`
	ProductionDate string   `json:"production_date,omitempty"`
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
