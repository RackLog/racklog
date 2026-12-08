package validation

// Requests of the instance admin area.

// UpdateUserRightsRequest sets the instance-wide rights of a user as a whole.
// Changing one's own rights needs ConfirmSelf.
type UpdateUserRightsRequest struct {
	IsInstanceAdmin        bool `json:"is_instance_admin"`
	IsUserManager          bool `json:"is_user_manager"`
	CanCreateOrganizations bool `json:"can_create_organizations"`
	// MaxOrganizations limits the organizations the user owns; nil for none.
	MaxOrganizations *int `json:"max_organizations" validate:"omitempty,min=0,max=10000"`
	ConfirmSelf      bool `json:"confirm_self"`
}

// CreatePlatformInvitationRequest creates a link to register on the installation.
type CreatePlatformInvitationRequest struct {
	CanCreateOrganizations bool `json:"can_create_organizations"`
	// ExpiresInDays defaults to 7.
	ExpiresInDays int    `json:"expires_in_days" validate:"omitempty,min=1,max=90"`
	Email         string `json:"email" validate:"omitempty,email,max=254"`
	Note          string `json:"note" validate:"max=200"`
}

// PlatformInvitationTokenRequest names a platform invitation by its token.
type PlatformInvitationTokenRequest struct {
	Token string `json:"token" validate:"required"`
}

// ResetPasswordWithLinkRequest sets a new password with a password link.
type ResetPasswordWithLinkRequest struct {
	Token    string `json:"token" validate:"required"`
	Password string `json:"password" validate:"required,min=8,max=72"`
}

// SetOrganizationOwnerRequest makes a user owner of an organization.
type SetOrganizationOwnerRequest struct {
	UserID int `json:"user_id" validate:"required,min=1"`
}

// UpdateInstanceSettingsRequest sets the settings of the installation as a whole.
type UpdateInstanceSettingsRequest struct {
	RegistrationOpen              bool   `json:"registration_open"`
	OrganizationCreation          string `json:"organization_creation" validate:"required,oneof=everyone permitted admins"`
	DefaultCanCreateOrganizations bool   `json:"default_can_create_organizations"`
	DefaultMaxOrganizations       *int   `json:"default_max_organizations" validate:"omitempty,min=0,max=10000"`
	Notice                        string `json:"notice" validate:"max=500"`
	Imprint                       string `json:"imprint" validate:"max=5000"`
}
