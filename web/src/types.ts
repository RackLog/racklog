// Data shapes of the RackLog API. They mirror backend/models and
// backend/validation, so the field names are the JSON names used on the wire.

/** What a member may do in an organization, from most to least. */
export type Role = 'owner' | 'admin' | 'inspector' | 'viewer'

export interface User {
  id: number
  email: string
  name: string
  is_instance_admin: boolean
}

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
}

export interface MaterialTypeInput extends Partial<ProductData> {
  name: string
  check_interval_days?: number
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
}

export interface CheckInput {
  /** Leave out to use the current time. */
  date?: string
  result: CheckResult
  /** At most CHECK_NOTE_MAX characters. A repair needs one. */
  note?: string
  /** Records a repair: a passed inspection that also puts the gear back into use. */
  repair?: boolean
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
}

export interface MaterialUpdateInput {
  /** Left out keeps the tag, "" removes it, anything else swaps it. */
  tag_id?: string
  alt_name?: string
  material_type_id: number
  info?: string
  production_date?: string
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
}

export interface ImportResult {
  success_count: number
  failure_count: number
  /** One message per row that was not imported. */
  errors: string[] | null
}
