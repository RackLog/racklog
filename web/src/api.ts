// Client for the RackLog API.
//
// The access token lives in memory only. The backend also sets an HttpOnly
// refresh-token cookie on login, which restoreSession() uses to get a new
// access token after a reload or when the old one has expired.

import type {
  CheckInput,
  ImportResult,
  Invitation,
  InvitationInfo,
  Me,
  Member,
  MaterialCreateInput,
  MaterialDetail,
  MaterialGroup,
  MaterialSummary,
  CatalogEntry,
  MaterialType,
  MaterialTypeInput,
  MaterialUpdateInput,
  OrganizationDetail,
  OrganizationOverview,
  RegisterInput,
  Role,
  Statistics,
  User,
  UserOrganization,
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
let organizationId: number | null = null
let refreshInFlight: Promise<boolean> | null = null
let onSessionLost: (() => void) | null = null

/** Registers a callback for when the session can no longer be refreshed. */
export function setSessionLostHandler(handler: (() => void) | null): void {
  onSessionLost = handler
}

/** Sets the organization that data requests are sent for. */
export function setOrganization(id: number | null): void {
  organizationId = id
}

async function toError(res: Response): Promise<ApiError> {
  const text = (await res.text()).trim()
  return new ApiError(res.status, text || res.statusText)
}

/** Posts to an endpoint that signs the user in and keeps the access token. */
async function signIn(path: string, body: unknown): Promise<void> {
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await toError(res)
  const data = (await res.json()) as TokenResponse
  accessToken = data.access_token
}

export const login = (email: string, password: string): Promise<void> =>
  signIn('/login', { email, password })

/** Creates an account and signs in. See RegisterInput for the two variants. */
export const register = (input: RegisterInput): Promise<void> => signIn('/register', input)

/** Whether this installation lets anyone create an account. */
export async function registrationEnabled(): Promise<boolean> {
  try {
    const res = await fetch('/api/config')
    return res.ok && ((await res.json()) as { registration_enabled: boolean }).registration_enabled
  } catch {
    return false
  }
}

/** What an invitation link is for, or null if it is no longer valid. */
export async function lookupInvitation(token: string): Promise<InvitationInfo | null> {
  const res = await fetch(`/api/invitations/lookup?token=${encodeURIComponent(token)}`)
  return res.ok ? ((await res.json()) as InvitationInfo) : null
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
  if (organizationId !== null) headers.set('X-Organization-ID', String(organizationId))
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

/** Calls an authenticated endpoint, e.g. api<Member[]>('/members'). */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await request(path, init)

  // Several endpoints answer 200 or 204 with an empty body.
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

export const listMaterialTypes = async (): Promise<MaterialType[]> =>
  (await api<MaterialType[] | null>('/material-types')) ?? []

/** The public product catalog. It is the same for every organization. */
export const listCatalog = async (): Promise<CatalogEntry[]> =>
  (await api<CatalogEntry[] | null>('/catalog')) ?? []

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
  tagId?: string
  active?: boolean
  materialTypeId?: number
  /** true returns only gear whose inspection is overdue. */
  overdue?: boolean
  /** Only active gear that is not overdue and becomes due within this many days (1 to 365). */
  dueWithinDays?: number
  limit?: number
  offset?: number
}

export async function searchMaterials(search: MaterialSearch = {}): Promise<MaterialSummary[]> {
  const params = new URLSearchParams()
  if (search.q) params.set('q', search.q)
  if (search.tagId) params.set('tag_id', search.tagId)
  if (search.active !== undefined) params.set('active', String(search.active))
  if (search.materialTypeId !== undefined) {
    params.set('material_type_id', String(search.materialTypeId))
  }
  if (search.overdue) params.set('overdue', 'true')
  if (search.dueWithinDays) params.set('due_within_days', String(search.dueWithinDays))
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
export async function findMaterialByTag(tagId: string): Promise<MaterialSummary | null> {
  const [match] = await searchMaterials({ tagId, limit: 1 })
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
  /** UUIDs of the gear to change. */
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

// Users, organizations, members and invitations.

export const getMe = (): Promise<Me> => api<Me>('/me')

/** `color` is a "#rrggbb" seed for the organization's theme, or "" for the default. */
export const createOrganization = (name: string, color = ''): Promise<UserOrganization> =>
  api<UserOrganization>('/organizations', json('POST', { name, color }))

/** Key numbers of every organization the user belongs to, ordered by name. */
export async function getOverview(): Promise<OrganizationOverview[]> {
  const data = await api<{ organizations: OrganizationOverview[] | null }>('/me/overview')
  return data.organizations ?? []
}

/** The current organization with key numbers and its newest inspections. */
export const getOrganization = (): Promise<OrganizationDetail> =>
  api<OrganizationDetail>('/organization')

/** Changes name and theme color of the current organization. `color: ""` resets it. */
export const updateOrganization = (input: { name: string; color: string }): Promise<void> =>
  api<void>('/organization', json('PATCH', input))

export const renameOrganization = (name: string): Promise<void> =>
  api<void>('/organization', json('PATCH', { name }))

/**
 * Deletes the current organization with all its gear, inspections and
 * memberships. `confirmName` must be its exact name. Owners only.
 */
export const deleteOrganization = (confirmName: string): Promise<void> =>
  api<void>('/organization', json('DELETE', { confirm_name: confirmName }))

export const updateProfile = (name: string): Promise<User> =>
  api<User>('/me', json('PATCH', { name }))

/**
 * Changes the password. Rejects with status 403 when `current` is wrong.
 * Other devices are signed out within 15 minutes.
 */
export const changePassword = (current: string, next: string): Promise<void> =>
  api<void>('/me/password', json('POST', { current_password: current, new_password: next }))

/** Joins the organization of an invitation as the signed-in user. */
export const acceptInvitation = (token: string): Promise<UserOrganization> =>
  api<UserOrganization>('/invitations/accept', json('POST', { token }))

export const listMembers = async (): Promise<Member[]> =>
  (await api<Member[] | null>('/members')) ?? []

export const updateMemberRole = (userId: number, role: Role): Promise<void> =>
  api<void>(`/members/${userId}`, json('PATCH', { role }))

/** Removes a member. With your own ID you leave the organization. */
export const removeMember = (userId: number): Promise<void> =>
  api<void>(`/members/${userId}`, { method: 'DELETE' })

export const listInvitations = async (): Promise<Invitation[]> =>
  (await api<Invitation[] | null>('/invitations')) ?? []

/** The returned invitation carries its token. It cannot be read again later. */
export const createInvitation = (role: Role, email: string): Promise<Invitation> =>
  api<Invitation>('/invitations', json('POST', { role, email }))

export const deleteInvitation = (id: number): Promise<void> =>
  api<void>(`/invitations/${id}`, { method: 'DELETE' })
