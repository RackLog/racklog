// Client for the RackLog API.
//
// The access token lives in memory only. The backend also sets an HttpOnly
// refresh-token cookie on login, which restoreSession() uses to get a new
// access token after a reload or when the old one has expired.

import type {
  CheckInput,
  ImportResult,
  Mandate,
  MaterialCreateInput,
  MaterialDetail,
  MaterialGroup,
  MaterialSummary,
  MaterialType,
  MaterialTypeInput,
  MaterialUpdateInput,
  Statistics,
} from './types'

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

interface TokenResponse {
  access_token: string
}

let accessToken: string | null = null
let mandateId: number | null = null
let refreshInFlight: Promise<boolean> | null = null
let onSessionLost: (() => void) | null = null

/** Registers a callback for when the session can no longer be refreshed. */
export function setSessionLostHandler(handler: (() => void) | null): void {
  onSessionLost = handler
}

/** Sets the mandate that data requests are sent for. */
export function setMandate(id: number | null): void {
  mandateId = id
}

async function toError(res: Response): Promise<ApiError> {
  const text = (await res.text()).trim()
  return new ApiError(res.status, text || res.statusText)
}

export async function login(username: string, password: string): Promise<void> {
  const res = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  if (!res.ok) throw await toError(res)
  const data = (await res.json()) as TokenResponse
  accessToken = data.access_token
}

/** Tries to get a new access token from the refresh cookie. */
export function restoreSession(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const res = await fetch('/api/refresh', { method: 'POST' })
      if (!res.ok) return false
      const data = (await res.json()) as TokenResponse
      accessToken = data.access_token
      return true
    } catch {
      return false
    } finally {
      refreshInFlight = null
    }
  })()
  return refreshInFlight
}

export async function logout(): Promise<void> {
  accessToken = null
  await fetch('/api/logout', { method: 'POST' }).catch(() => undefined)
}

function send(path: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers)
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
  if (mandateId !== null) headers.set('X-Mandate-ID', String(mandateId))
  // FormData sets its own multipart content type.
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json')
  return fetch(`/api${path}`, { ...init, headers })
}

/** Sends an authenticated request and renews the session once if needed. */
async function request(path: string, init: RequestInit = {}): Promise<Response> {
  let res = await send(path, init)

  if (res.status === 401 && (await restoreSession())) {
    res = await send(path, init)
  }
  if (res.status === 401) {
    accessToken = null
    onSessionLost?.()
  }
  if (!res.ok) throw await toError(res)
  return res
}

/** Calls an authenticated endpoint, e.g. api<Mandate[]>('/mandats'). */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await request(path, init)

  // Several endpoints answer 200 or 204 with an empty body.
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

export const listMandates = async (): Promise<Mandate[]> =>
  // The API returns null instead of an empty list.
  (await api<Mandate[] | null>('/mandats')) ?? []

export const createMandate = (name: string): Promise<Mandate> =>
  api<Mandate>('/mandats', { method: 'POST', body: JSON.stringify({ name }) })

export const listMaterialTypes = async (): Promise<MaterialType[]> =>
  (await api<MaterialType[] | null>('/material-types')) ?? []

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
})

export const createMaterialType = (input: MaterialTypeInput): Promise<MaterialType> =>
  api<MaterialType>('/material-types', json('POST', input))

export const updateMaterialType = (id: number, input: MaterialTypeInput): Promise<void> =>
  api<void>(`/material-types/${id}`, json('PUT', input))

export const deleteMaterialType = (id: number): Promise<void> =>
  api<void>(`/material-types/${id}`, { method: 'DELETE' })

export interface MaterialSearch {
  /** Matches the tag ID and the name. */
  q?: string
  /** Matches the tag ID exactly, ignoring case. */
  uuid?: string
  active?: boolean
  materialTypeId?: number
  /** true returns only gear whose inspection is overdue. */
  overdue?: boolean
  limit?: number
  offset?: number
}

export async function searchMaterials(search: MaterialSearch = {}): Promise<MaterialSummary[]> {
  const params = new URLSearchParams()
  if (search.q) params.set('q', search.q)
  if (search.uuid) params.set('uuid', search.uuid)
  if (search.active !== undefined) params.set('active', String(search.active))
  if (search.materialTypeId !== undefined) {
    params.set('material_type_id', String(search.materialTypeId))
  }
  if (search.overdue) params.set('overdue', 'true')
  if (search.limit !== undefined) params.set('limit', String(search.limit))
  if (search.offset) params.set('offset', String(search.offset))
  return (await api<MaterialSummary[] | null>(`/materials?${params}`)) ?? []
}

export const getMaterial = (id: number): Promise<MaterialDetail> =>
  api<MaterialDetail>(`/materials/${id}`)

/** Creates the material together with a first inspection. */
export const createMaterial = (input: MaterialCreateInput): Promise<MaterialDetail> =>
  api<MaterialDetail>('/materials', json('POST', input))

export const updateMaterial = (id: number, input: MaterialUpdateInput): Promise<MaterialDetail> =>
  api<MaterialDetail>(`/materials/${id}`, json('PUT', input))

export const deleteMaterial = (id: number): Promise<void> =>
  api<void>(`/materials/${id}`, { method: 'DELETE' })

/** Deactivating also removes the material from its group. */
export const setMaterialActive = (id: number, active: boolean): Promise<MaterialDetail> =>
  api<MaterialDetail>(`/materials/${id}/active`, json('PATCH', { active }))

/** A "Discarded" inspection also deactivates the material. */
export const addCheck = (materialId: number, input: CheckInput): Promise<{ id: number }> =>
  api<{ id: number }>(`/materials/${materialId}/checks`, json('POST', input))

/** Finds a piece of gear by its exact tag ID, or null. */
export async function findMaterialByTag(uuid: string): Promise<MaterialSummary | null> {
  const [match] = await searchMaterials({ uuid, limit: 1 })
  return match ?? null
}

// Groups: gear that belongs together. A group needs at least two members;
// the server deletes a group that falls below that.

export const createMaterialGroup = (name: string): Promise<MaterialGroup> =>
  api<MaterialGroup>('/material-groups', json('POST', { name }))

export const addMaterialToGroup = (materialId: number, groupId: number): Promise<void> =>
  api<void>(`/materials/${materialId}/groups`, json('POST', { group_id: groupId }))

export const removeMaterialFromGroup = (materialId: number, groupId: number): Promise<void> =>
  api<void>(`/materials/${materialId}/groups/${groupId}`, { method: 'DELETE' })

/** Moves all members of the source group into the target group. */
export const mergeMaterialGroups = (sourceGroupId: number, targetGroupId: number): Promise<void> =>
  api<void>(
    '/material-groups/merge',
    json('POST', { source_group_id: sourceGroupId, target_group_id: targetGroupId }),
  )

/** Dates are "YYYY-MM-DD", both days included. */
export async function getStatistics(startDate: string, endDate: string): Promise<Statistics> {
  const params = new URLSearchParams({ start_date: startDate, end_date: endDate })
  const data = await api<{ summary: Statistics['summary'] | null; detailed: Statistics['detailed'] | null }>(
    `/statistics?${params}`,
  )
  return { summary: data.summary ?? [], detailed: data.detailed ?? [] }
}

/** Downloads the inspection report for the date range as a PDF. */
export async function exportPdf(startDate: string, endDate: string, title: string): Promise<Blob> {
  const params = new URLSearchParams({ start_date: startDate, end_date: endDate, title })
  return (await request(`/export/pdf?${params}`)).blob()
}

export interface CsvImport {
  file: File
  materialTypeId: number
}

/** Imports gear from a semicolon-separated CSV file. */
export function importCsv({ file, materialTypeId }: CsvImport): Promise<ImportResult> {
  const body = new FormData()
  body.set('file', file)
  body.set('material_type_id', String(materialTypeId))
  return api<ImportResult>('/import/csv', { method: 'POST', body })
}

export interface BulkUpdate {
  /** Exact tag IDs of the gear to change. */
  uuids: string[]
  material_type_id?: number
  production_date?: string
  info?: string
}

/** Changes the given fields on several pieces of gear. Resolves with how many changed. */
export async function bulkUpdateMaterials(update: BulkUpdate): Promise<number> {
  const data = await api<{ updated_count: number }>('/materials/bulk-update', json('POST', update))
  return data.updated_count
}
