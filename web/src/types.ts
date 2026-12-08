// Data shapes of the RackLog API. They mirror backend/models and
// backend/validation, so the field names are the JSON names used on the wire.

/** What a member may do in an organization, from most to least. */
export type Role = 'owner' | 'admin' | 'inspector' | 'viewer'

export interface User {
  id: number
  email: string
  name: string
  is_instance_admin: boolean
  /** May manage users and platform invitations in the admin area, not the settings. */
  is_user_manager: boolean
}

/** Access to the instance admin area: none, user management, or everything. */
export type AdminLevel = '' | 'users' | 'full'

/** A club, gym or company as seen by one of its members. */
export interface UserOrganization {
  id: number
  name: string
  role: Role
  /** "#rrggbb" seed of the organization's theme; empty means the default. */
  color: string
}

/** Key numbers of an organization. */
export interface OrgStats {
  /** Gear in use. */
  active: number
  inactive: number
  /** Active gear whose inspection is overdue. */
  overdue: number
  /** Active gear that becomes due within the next 30 days. */
  due_soon: number
  /** Inspections recorded in the last 30 days. */
  checks_30d: number
  members: number
}

/** An organization with its key numbers, for the overview across organizations. */
export interface OrganizationOverview extends UserOrganization {
  stats: OrgStats
}

/** One of the newest inspections of an organization. */
export interface RecentCheck {
  id: number
  /** ISO timestamp */
  date: string
  result: CheckResult
  material_id: number
  /** The gear's name, else its tag ID, else the name of its type. */
  material_name: string
  /** Empty for gear without a tag. */
  tag_id: string
  /** The inspector, or "" for old and imported inspections. */
  checked_by_name: string
  /** A passed inspection that documents a repair. */
  repair?: boolean
}

/** Everything the overview page of one organization shows. */
export interface OrganizationDetail extends UserOrganization {
  created_at: string
  stats: OrgStats
  /** The 10 newest inspections, newest first. */
  recent_checks: RecentCheck[]
}

/** The signed-in user and where they belong. */
export interface Me {
  user: User
  organizations: UserOrganization[]
  can_create_organization: boolean
  /** What of the admin area at #/admin the user may use; '' for nothing. */
  admin_level: AdminLevel
  /** A notice of the instance admins shown to everyone as a banner; '' for none. */
  instance_notice: string
  /** Whether the installation has an Impressum, see getImprint. */
  has_imprint: boolean
}

/** A user as seen by the admins of an organization. */
export interface Member {
  user_id: number
  name: string
  email: string
  role: Role
  joined_at: string
}

export interface Invitation {
  id: number
  role: Role
  /** Who it was meant for. Only a note, anyone with the link can use it. */
  email: string
  created_at: string
  expires_at: string
  /** Only present right after creating the invitation. */
  token?: string
}

/** What an invitation link is for, shown before signing in. */
export interface InvitationInfo {
  organization_name: string
  role: Role
  email: string
}

export interface RegisterInput {
  email: string
  name: string
  password: string
  /** Creates a new organization. Leave out when using an invitation. */
  organization_name?: string
  invitation_token?: string
  /** Token of a platform invitation from the admin area: registers without an organization. */
  platform_invitation_token?: string
}

/** The kinds of gear a material type or catalog entry can be. */
export type GearCategory =
  | 'harness'
  | 'helmet'
  | 'lanyard'
  | 'fall_arrester'
  | 'rope'
  | 'sling'
  | 'connector'
  | 'descender'
  | 'ascender'
  | 'belay_device'
  | 'auto_belay'
  | 'pulley'
  | 'anchor'
  | 'rescue'
  | 'via_ferrata'
  | 'other'

export type GearMaterial = 'textile' | 'metal' | 'mixed'

/** The product data a material type can carry. Everything is optional. */
export interface ProductData {
  manufacturer: string
  model: string
  part_number: string
  category: GearCategory | ''
  /** Standards the product is certified to, separated by commas. */
  standards: string
  material: GearMaterial | ''
  /** Counted from the date of manufacture. Missing means no limit. */
  lifespan_years?: number
  weight_g?: number
  /** Minimum breaking strength. */
  strength_kn?: number
  /** Highest rated user weight or working load. */
  max_load_kg?: number
  manual_url: string
  product_url: string
  /** The public catalog entry this type was copied from, or empty. */
  catalog_key: string
}

export interface MaterialType extends ProductData {
  id: number
  name: string
  /** Days between inspections. Missing means no inspection interval. */
  check_interval_days?: number
  organization_id: number
  /**
   * The spare parts of the type, in the order they are listed. The server
   * always sends the list; copies stored by an older version lack it.
   */
  parts?: MaterialTypePart[]
}

/** A spare part that can be replaced on gear of a type. */
export interface MaterialTypePart {
  id: number
  name: string
}

export interface MaterialTypeInput extends Partial<ProductData> {
  name: string
  check_interval_days?: number
  /**
   * Replaces the type's spare parts, in this order: `id` keeps or renames a
   * part the type has, a part without `id` is new, a part left out is
   * removed. Leave the whole list out to keep the parts as they are.
   */
  parts?: { id?: number; name: string }[]
}

/** A product in the public catalog, as described by its manufacturer. */
export interface CatalogEntry {
  key: string
  manufacturer: string
  model: string
  part_number: string
  category: GearCategory
  standards: string[]
  material: GearMaterial | ''
  lifespan_years: number | null
  lifespan_unlimited: boolean
  check_interval_months: number | null
  weight_g: number | null
  strength_kn: number | null
  max_load_kg: number | null
  manual_url: string
  product_url: string
}

export type CheckResult = 'Passed' | 'Discarded'

export interface Check {
  id: number
  /** ISO timestamp */
  date: string
  result: CheckResult
  id_material: number
  organization_id: number
  /** The inspector. Missing for old and imported inspections. */
  checked_by_name?: string
  /** What the inspector wrote down, e.g. what was repaired. */
  note?: string
  /** A passed inspection that documents a repair. */
  repair?: boolean
  /** Recorded on this device and not on the server yet. Never sent by the API. */
  pending?: boolean
  /** The ID the client chose for the inspection, if it chose one. */
  client_id?: string
  /** Names of the spare parts replaced in a repair, as they were called then. */
  parts?: string[]
}

export interface CheckInput {
  /** Leave out to use the current time. */
  date?: string
  result: CheckResult
  /** At most CHECK_NOTE_MAX characters. A repair needs one, unless it names parts. */
  note?: string
  /** Records a repair: a passed inspection that also puts the gear back into use. */
  repair?: boolean
  /** Spare parts of the gear's type replaced in this repair. Only with `repair`. */
  parts?: MaterialTypePart[]
  /** A UUID that makes the request safe to repeat, see addCheck in api.ts. */
  client_id?: string
}

/** A piece of gear as it appears in search results. */
export interface MaterialSummary {
  id: number
  /** Identifies the gear for good. Generated by the server. */
  uuid: string
  /** The tag ID read from NFC, QR code or Data Matrix. Empty for gear without a tag. */
  tag_id: string
  alt_name: string
  material_type_id: number
  material_type_name: string
  created_at: string
  active: boolean
  last_check_date?: string
  is_overdue: boolean
  info: string
  /** Format YYYY-MM, or empty. */
  production_date: string
  organization_id: number
  has_links: boolean
  group_id?: number
  /** The collection the gear is in; absent for none. */
  collection_id?: number
  collection_name?: string
}

export interface LinkedMaterial {
  id: number
  uuid: string
  tag_id: string
  alt_name: string
  material_type_name: string
  active: boolean
  last_check_date?: string
  is_overdue: boolean
  link_type: string
  group_name?: string
  group_id: number
}

/** A piece of gear with its inspection history and linked items. */
export interface MaterialDetail extends MaterialSummary {
  checks: Check[] | null
  linked_materials: LinkedMaterial[] | null
  /**
   * Set by the app, never by the API: without a connection only the list row
   * of this gear was on the device, so history and linked gear are unknown.
   */
  history_missing?: boolean
}

export interface MaterialCreateInput {
  /** Left out or empty for gear without a tag. */
  tag_id?: string
  alt_name?: string
  material_type_id: number
  info?: string
  production_date?: string
  initial_check_date?: string
  initial_check_result?: CheckResult
  /** 0 or left out for no collection. */
  collection_id?: number
}

export interface MaterialUpdateInput {
  /** Left out keeps the tag, "" removes it, anything else swaps it. */
  tag_id?: string
  alt_name?: string
  material_type_id: number
  info?: string
  production_date?: string
  /** Left out keeps the collection, 0 takes the gear out, anything else moves it. */
  collection_id?: number
}

export interface MaterialGroup {
  id: number
  name: string
  created_at: string
  organization_id: number
}

/** Inspections in a date range. Per gear only its latest inspection counts. */
export interface Statistics {
  summary: {
    material_type_id: number
    material_type: string
    passed_count: number
    discarded_count: number
  }[]
  detailed: {
    material_id: number
    material_type_id: number
    material_type: string
    /** Empty for gear without a tag. */
    tag_id: string
    /** Empty for gear without a name. */
    alt_name: string
    check_date: string
    check_result: CheckResult
    note?: string
    repair?: boolean
    /** The parts replaced in this inspection; only for a repair. */
    parts?: string[]
  }[]
  /** Gear in use without an inspection in the range: what is still to do. */
  open: {
    id: number
    material_type_id: number
    material_type: string
    tag_id: string
    alt_name: string
    /** The latest inspection at any time; null if there is none. */
    last_check_date: string | null
  }[]
  /** The gear repaired in the range, each with how often and which parts. */
  repairs: RepairCount[]
  /**
   * The day (YYYY-MM-DD, UTC) of the organization's first inspection at any
   * time; as start_date it takes in every inspection. Null without any.
   */
  first_check_date: string | null
}

/** How often one piece of gear was repaired in a range (#4). */
export interface RepairCount {
  material_id: number
  material_type_id: number
  material_type: string
  /** Empty for gear without a tag. */
  tag_id: string
  /** Empty for gear without a name. */
  alt_name: string
  /** False for gear that has been discarded since. */
  active: boolean
  /** The repairs in the range, at least 1. */
  count: number
  /** The newest repair in the range. */
  last_date: string
  /** The parts replaced in the range, most often replaced first, then by name. */
  parts: { name: string; count: number }[]
}

export interface ImportResult {
  success_count: number
  failure_count: number
  /** One message per row that was not imported. */
  errors: string[] | null
}

// Collections (#2)

/** An area the gear of an organization is split into. Gear is in at most one. */
export interface Collection {
  id: number
  name: string
  /** "#rrggbb" or empty. */
  color: string
  position: number
  created_at: string
  organization_id: number
  material_count: number
}

export interface CollectionInput {
  name: string
  color?: string
}

// Photos of inspections (#7)

/** Describes the photo of an inspection; the image is GET /photos/{id}. */
export interface CheckPhoto {
  id: number
  check_id: number
  content_type: string
  size_bytes: number
  created_at: string
}

// Instance admin area (#6)

export interface AdminUser {
  id: number
  email: string
  name: string
  created_at: string
  last_login_at?: string
  disabled_at?: string
  is_instance_admin: boolean
  is_user_manager: boolean
  can_create_organizations: boolean
  /** Limit of organizations the user owns; null for none. */
  max_organizations: number | null
  organizations: number
  owned_organizations: number
  /** Highest role in any organization, or ''. */
  highest_role: Role | ''
}

/** Set as a whole with PUT /admin/users/{id}/rights. */
export interface UserRights {
  is_instance_admin: boolean
  is_user_manager: boolean
  can_create_organizations: boolean
  max_organizations: number | null
  /** Must be true when changing one's own rights. */
  confirm_self?: boolean
}

export type PlatformInvitationStatus = 'open' | 'redeemed' | 'revoked' | 'expired'

export interface PlatformInvitation {
  id: number
  can_create_organizations: boolean
  email: string
  note: string
  created_by_name: string
  created_at: string
  expires_at: string
  redeemed_by_name: string
  redeemed_at?: string
  revoked_at?: string
  status: PlatformInvitationStatus
  /** Only present right after creating it. */
  token?: string
}

export interface PlatformInvitationInput {
  can_create_organizations: boolean
  /** 1 to 90, default 7. */
  expires_in_days?: number
  email?: string
  note?: string
}

/** What a platform invitation link is for, shown before registering. */
export interface PlatformInvitationInfo {
  email: string
  can_create_organizations: boolean
  expires_at: string
}

export interface PasswordLink {
  token: string
  expires_at: string
}

export interface PasswordResetInfo {
  email: string
  name: string
}

/** Key numbers only, never gear or inspections. */
export interface AdminOrganization {
  id: number
  name: string
  color: string
  created_at: string
  owner_names: string[]
  members: number
  active_gear: number
  overdue: number
  last_check_at?: string
}

export type AdminAction =
  | 'user.rights'
  | 'user.disable'
  | 'user.enable'
  | 'user.delete'
  | 'user.logout'
  | 'user.password_link'
  | 'platform_invitation.create'
  | 'platform_invitation.revoke'
  | 'platform_invitation.redeem'
  | 'organization.delete'
  | 'organization.owner'
  | 'settings.update'

export interface AdminEvent {
  id: number
  created_at: string
  actor_id?: number
  actor_name: string
  action: AdminAction
  target_user_id?: number
  target_organization_id?: number
  target_name: string
  details: Record<string, unknown>
}

export type OrganizationCreation = 'everyone' | 'permitted' | 'admins'

export interface InstanceSettings {
  registration_open: boolean
  /** ALLOW_REGISTRATION is set in the environment and decides registration_open. */
  registration_locked_by_env: boolean
  organization_creation: OrganizationCreation
  default_can_create_organizations: boolean
  default_max_organizations: number | null
  notice: string
  /** The Impressum of whoever runs the installation, public; '' for none. */
  imprint: string
}

export interface InstanceCounts {
  users: number
  organizations: number
  gear: number
  checks: number
}

export interface InstanceOverview {
  totals: InstanceCounts
  last_30_days: InstanceCounts
  /** Week is the Monday, "YYYY-MM-DD". */
  checks_per_week: { week: string; count: number }[]
  most_active: { id: number; name: string; checks_30d?: number }[]
  without_owner: { id: number; name: string }[]
  inactive: { id: number; name: string; last_check_at?: string }[]
  users_without_organization: { id: number; name: string; email: string }[]
  open_invitations: number
  system: { version: string; database_bytes: number; last_backup_at?: string }
}
