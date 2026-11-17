// Data shapes of the RackLog API. They mirror backend/models and
// backend/validation, so the field names are the JSON names used on the wire.

/** A separate inventory, e.g. one per club or site. */
export interface Mandate {
  id: number
  name: string
  is_default: boolean
}

export interface MaterialType {
  id: number
  name: string
  /** Days between inspections. Missing means no inspection interval. */
  check_interval_days?: number
  mandate_id: number
}

export interface MaterialTypeInput {
  name: string
  check_interval_days?: number
}

export type CheckResult = 'Passed' | 'Discarded'

export interface Check {
  id: number
  /** ISO timestamp */
  date: string
  result: CheckResult
  id_material: number
  mandate_id: number
}

export interface CheckInput {
  /** Leave out to use the current time. */
  date?: string
  result: CheckResult
}

/** A piece of gear as it appears in search results. */
export interface MaterialSummary {
  id: number
  /** The tag ID read from NFC, QR code or Data Matrix. */
  uuid: string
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
  mandate_id: number
  has_links: boolean
  group_id?: number
}

export interface LinkedMaterial {
  id: number
  uuid: string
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
}

export interface MaterialCreateInput {
  uuid: string
  alt_name?: string
  material_type_id: number
  info?: string
  production_date?: string
  initial_check_date?: string
  initial_check_result?: CheckResult
}

export interface MaterialUpdateInput {
  uuid?: string
  alt_name?: string
  material_type_id: number
  info?: string
  production_date?: string
}

export interface MaterialGroup {
  id: number
  name: string
  created_at: string
  mandate_id: number
}

/** Inspections in a date range. Per gear only its latest inspection counts. */
export interface Statistics {
  summary: {
    material_type: string
    passed_count: number
    discarded_count: number
  }[]
  detailed: {
    material_type: string
    uuid: string
    check_date: string
    check_result: CheckResult
  }[]
}

export interface ImportResult {
  success_count: number
  failure_count: number
  /** One message per row that was not imported. */
  errors: string[] | null
}
