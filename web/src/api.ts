// Client for the RackLog API.
//
// The access token lives in memory only. The backend also sets an HttpOnly
// refresh-token cookie on login, which restoreSession() uses to get a new
// access token after a reload or when the old one has expired.
//
// Without a connection the client answers reads from what the device stored
// the last time it was online, and keeps new inspections until the server can
// be reached again (see src/offline).

import { CLEARABLE, clear, META, read, RESPONSES, write } from './offline/db'
import { detailFromSummary, loadGear, saveGear, searchLocally } from './offline/gear'
import { reportReachable } from './offline/network'
import { detailWithPending, queueCheck, withPending, type PendingCheck } from './offline/outbox'
import { apiUrl } from './server'
import type {
  CheckInput,
  CheckResult,
  Collection,
  CollectionInput,
  PasswordResetInfo,
  PlatformInvitationInfo,
  ImportResult,
  ScannableResult,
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
  OrganizationLogo,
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

/** The server could not be reached. `status` is 0. */
export class OfflineError extends ApiError {
  constructor() {
    super(0, 'the server could not be reached')
    this.name = 'OfflineError'
  }
}

type Refresh = 'ok' | 'rejected' | 'offline'

interface TokenResponse {
  access_token: string
}

let accessToken: string | null = null
let organizationId: number | null = null
let refreshInFlight: Promise<Refresh> | null = null
let onSessionLost: (() => void) | null = null

/** Registers a callback for when the session can no longer be refreshed. */
export function setSessionLostHandler(handler: (() => void) | null): void {
  onSessionLost = handler
}

/** Sets the organization that data requests are sent for. */
export function setOrganization(id: number | null): void {
  organizationId = id
}

// Whether this browser has signed in before. Without a connection the session
// cannot be checked, and this decides between the stored data and the login.
const SESSION_FLAG = 'racklog.signed-in'

function rememberSession(signedIn: boolean): void {
  try {
    if (signedIn) localStorage.setItem(SESSION_FLAG, '1')
    else localStorage.removeItem(SESSION_FLAG)
  } catch {
    // Storage is blocked; the app then asks for the login when offline.
  }
}

// Set when the user signed out while the server could not be reached. The
// refresh-token cookie is then still valid, and only the server can end it.
const SIGN_OUT_FLAG = 'racklog.sign-out-pending'

function signOutPending(): boolean {
  try {
    return localStorage.getItem(SIGN_OUT_FLAG) === '1'
  } catch {
    return false
  }
}

function setSignOutPending(pending: boolean): void {
  try {
    if (pending) localStorage.setItem(SIGN_OUT_FLAG, '1')
    else localStorage.removeItem(SIGN_OUT_FLAG)
  } catch {
    // Without storage the sign-out cannot be finished later.
  }
}

/** Ends the session on the server. Resolves false if it could not be reached. */
async function endServerSession(): Promise<boolean> {
  try {
    await reach(apiUrl('/logout'), { method: 'POST' })
    return true
  } catch {
    return false
  }
}

function hadSession(): boolean {
  try {
    return localStorage.getItem(SESSION_FLAG) === '1'
  } catch {
    return false
  }
}

/** Answers that mean "no server behind the proxy", not an answer of RackLog. */
const GATEWAY_ERRORS = [502, 503, 504]

/** fetch() that reports whether the server was reached and throws OfflineError if not. */
async function reach(url: string, init?: RequestInit): Promise<Response> {
  let res: Response
  try {
    res = await fetch(url, init)
  } catch (err) {
    // An aborted request says nothing about the connection.
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    reportReachable(false)
    throw new OfflineError()
  }
  if (GATEWAY_ERRORS.includes(res.status)) {
    reportReachable(false)
    throw new OfflineError()
  }
  reportReachable(true)
  return res
}

/** Forgets everything the device stored for reading without a connection. */
async function forgetStoredData(): Promise<void> {
  await Promise.all(CLEARABLE.map((store) => clear(store)))
}

async function toError(res: Response): Promise<ApiError> {
  const text = (await res.text()).trim()
  return new ApiError(res.status, text || res.statusText)
}

/** Posts to an endpoint that signs the user in and keeps the access token. */
async function signIn(path: string, body: unknown): Promise<void> {
  const res = await reach(apiUrl(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await toError(res)
  const data = (await res.json()) as TokenResponse
  accessToken = data.access_token
  rememberSession(true)
  // Signing in replaced the cookie an unfinished sign-out was about.
  setSignOutPending(false)
}

export const login = (email: string, password: string): Promise<void> =>
  signIn('/login', { email, password })

/** Creates an account and signs in. See RegisterInput for the two variants. */
export const register = (input: RegisterInput): Promise<void> => signIn('/register', input)

/** Whether this installation lets anyone create an account. */
export async function registrationEnabled(): Promise<boolean> {
  try {
    const res = await fetch(apiUrl('/config'))
    return res.ok && ((await res.json()) as { registration_enabled: boolean }).registration_enabled
  } catch {
    return false
  }
}

/**
 * The Impressum of the installation, also without signing in. '' when there
 * is none, null when it could not be loaded.
 */
export async function getImprint(): Promise<string | null> {
  try {
    const res = await fetch(apiUrl('/imprint'))
    return res.ok ? ((await res.json()) as { imprint: string }).imprint : null
  } catch {
    return null
  }
}

/** What an invitation link is for, or null if it is no longer valid. */
export async function lookupInvitation(token: string): Promise<InvitationInfo | null> {
  const res = await fetch(apiUrl(`/invitations/lookup?token=${encodeURIComponent(token)}`))
  return res.ok ? ((await res.json()) as InvitationInfo) : null
}

/** Tries to get a new access token from the refresh cookie. */
function refresh(): Promise<Refresh> {
  refreshInFlight ??= (async (): Promise<Refresh> => {
    try {
      // A sign-out from a time without a connection comes first, or the old
      // cookie would sign the user straight back in.
      if (signOutPending()) {
        if (await endServerSession()) setSignOutPending(false)
        return 'rejected'
      }
      const res = await reach(apiUrl('/refresh'), { method: 'POST' })
      if (!res.ok) {
        rememberSession(false)
        return 'rejected'
      }
      const data = (await res.json()) as TokenResponse
      accessToken = data.access_token
      rememberSession(true)
      return 'ok'
    } catch {
      return 'offline'
    } finally {
      refreshInFlight = null
    }
  })()
  return refreshInFlight
}

/**
 * Whether the user is signed in. Without a connection that cannot be checked,
 * so a browser that was signed in before counts as signed in and works with
 * the stored data until the server answers again.
 */
export async function restoreSession(): Promise<boolean> {
  const result = await refresh()
  return result === 'ok' || (result === 'offline' && hadSession())
}

export async function logout(): Promise<void> {
  accessToken = null
  rememberSession(false)
  await forgetStoredData()
  // Without a connection the server keeps the session. It is ended before
  // the next attempt to restore it, see refresh().
  if (!(await endServerSession())) setSignOutPending(true)
}

/**
 * Ends the session on this device without asking the server, and drops the
 * stored data. For the native app when the user switches to another server.
 */
export async function forgetSession(): Promise<void> {
  accessToken = null
  rememberSession(false)
  await forgetStoredData()
}

/**
 * Tells the client who is signed in. Data stored for another user is
 * dropped, so nobody reads a predecessor's gear on a shared device.
 */
export async function setStoredDataOwner(userId: number): Promise<void> {
  const owner = await read<number>(META, 'owner')
  if (owner !== undefined && owner !== userId) await forgetStoredData()
  if (owner !== userId) await write(META, userId, 'owner')
}

/** `organization` overrides the organization of the current page. */
function send(path: string, init: RequestInit, organization: number | null): Promise<Response> {
  const headers = new Headers(init.headers)
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
  if (organization !== null) headers.set('X-Organization-ID', String(organization))
  // FormData sets its own multipart content type.
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json')
  return reach(apiUrl(path), { ...init, headers })
}

/** Sends an authenticated request and renews the session once if needed. */
export async function request(
  path: string,
  init: RequestInit = {},
  organization: number | null = organizationId,
): Promise<Response> {
  let res = await send(path, init, organization)

  if (res.status === 401) {
    const renewed = await refresh()
    // The connection dropped between the two requests. The session is not lost.
    if (renewed === 'offline') throw new OfflineError()
    if (renewed === 'ok') res = await send(path, init, organization)
  }
  if (res.status === 401) {
    accessToken = null
    rememberSession(false)
    void forgetStoredData()
    onSessionLost?.()
  }
  if (!res.ok) throw await toError(res)
  return res
}

/** Answers that are the same for every organization of the user. */
const sharedPath = (path: string): boolean => path.startsWith('/me') || path.startsWith('/catalog')

/**
 * Searches are not stored one by one; without a connection they are answered
 * from the stored gear list instead (see searchMaterials).
 */
// Admin answers are never served from the device: rights may have changed.
const storable = (path: string): boolean => !path.startsWith('/materials?') && !path.startsWith('/admin')

const responseKey = (path: string): string =>
  `${sharedPath(path) ? '-' : (organizationId ?? '-')}:${path}`

const parse = <T,>(text: string): T => (text ? JSON.parse(text) : undefined) as T

/**
 * Calls an authenticated endpoint, e.g. api<Member[]>('/members').
 *
 * Answers to reads are kept on the device. If the server cannot be reached,
 * the last answer to the same request is returned instead; without one the
 * call rejects with an OfflineError.
 */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isRead = (init.method ?? 'GET').toUpperCase() === 'GET'
  const key = isRead && storable(path) ? responseKey(path) : null

  try {
    const res = await request(path, init)
    // Several endpoints answer 200 or 204 with an empty body.
    const text = await res.text()
    if (key) void write(RESPONSES, text, key)
    return parse<T>(text)
  } catch (err) {
    if (key && err instanceof OfflineError) {
      const stored = await read<string>(RESPONSES, key)
      if (stored !== undefined) return parse<T>(stored)
    }
    throw err
  }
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
  /** Only gear in this collection; 'none' for gear in no collection. */
  collection?: number | 'none'
  limit?: number
  offset?: number
}

function searchPath(search: MaterialSearch): string {
  const params = new URLSearchParams()
  if (search.q) params.set('q', search.q)
  if (search.tagId) params.set('tag_id', search.tagId)
  if (search.active !== undefined) params.set('active', String(search.active))
  if (search.materialTypeId !== undefined) {
    params.set('material_type_id', String(search.materialTypeId))
  }
  if (search.overdue) params.set('overdue', 'true')
  if (search.dueWithinDays) params.set('due_within_days', String(search.dueWithinDays))
  if (search.collection !== undefined) params.set('collection', String(search.collection))
  if (search.limit !== undefined) params.set('limit', String(search.limit))
  if (search.offset) params.set('offset', String(search.offset))
  return `/materials?${params}`
}

/** The stored material types of the current organization, if any. */
async function storedMaterialTypes(): Promise<MaterialType[] | undefined> {
  const stored = await read<string>(RESPONSES, responseKey('/material-types'))
  return stored === undefined ? undefined : (parse<MaterialType[] | null>(stored) ?? [])
}

/**
 * Searches the gear of the current organization. Without a connection the
 * search runs over the gear list stored on the device; it rejects with an
 * OfflineError if that organization was never opened while online.
 *
 * Inspections that still wait on this device are already counted in.
 */
export async function searchMaterials(search: MaterialSearch = {}): Promise<MaterialSummary[]> {
  const organization = organizationId
  if (organization === null) return (await api<MaterialSummary[] | null>(searchPath(search))) ?? []
  try {
    const found = (await api<MaterialSummary[] | null>(searchPath(search))) ?? []
    return found.map((m) => withPending(m, organization))
  } catch (err) {
    if (!(err instanceof OfflineError)) throw err
    const snapshot = await loadGear(organization)
    if (!snapshot) throw err
    // Filter after counting the waiting inspections in, so gear that was
    // discarded offline leaves the "active" list right away.
    const items = snapshot.items.map((m) => withPending(m, organization))
    return searchLocally(items, search, await storedMaterialTypes())
  }
}

/** The most gear one request returns; the server caps `limit` at this. */
const SNAPSHOT_PAGE = 10_000

/**
 * Downloads the whole gear list of the current organization to the device,
 * for searching and scanning without a connection. Resolves false if the
 * server could not be reached or the device could not store the list.
 */
export async function downloadGear(): Promise<boolean> {
  const organization = organizationId
  if (organization === null) return false
  try {
    const items: MaterialSummary[] = []
    for (let offset = 0; ; offset += SNAPSHOT_PAGE) {
      const res = await request(searchPath({ limit: SNAPSHOT_PAGE, offset }), {}, organization)
      const page = ((await res.json()) as MaterialSummary[] | null) ?? []
      items.push(...page)
      if (page.length < SNAPSHOT_PAGE) break
    }
    return await saveGear(organization, items)
  } catch {
    return false
  }
}

/**
 * A piece of gear with its history. Without a connection it comes from the
 * device: the page as it was last opened, else the row of the stored gear
 * list (then `history_missing` is set).
 */
export async function getMaterial(id: number): Promise<MaterialDetail> {
  const organization = organizationId
  if (organization === null) return api<MaterialDetail>(`/materials/${id}`)
  try {
    return detailWithPending(await api<MaterialDetail>(`/materials/${id}`), organization)
  } catch (err) {
    if (!(err instanceof OfflineError)) throw err
    const row = (await loadGear(organization))?.items.find((m) => m.id === id)
    if (!row) throw err
    return detailWithPending(detailFromSummary(row), organization)
  }
}

/** Creates the material together with a first inspection. */
export const createMaterial = (input: MaterialCreateInput): Promise<MaterialDetail> =>
  api<MaterialDetail>('/materials', json('POST', input))

export const updateMaterial = (id: number, input: MaterialUpdateInput): Promise<MaterialDetail> =>
  api<MaterialDetail>(`/materials/${id}`, json('PUT', input))

export const deleteMaterial = (id: number): Promise<void> =>
  api<void>(`/materials/${id}`, { method: 'DELETE' })

/** Puts another tag on the material and leaves everything else as it is. */
export const setMaterialTag = (id: number, tagId: string): Promise<MaterialDetail> =>
  api<MaterialDetail>(`/materials/${id}/tag`, json('PATCH', { tag_id: tagId }))

/** Deactivating also removes the material from its group. */
export const setMaterialActive = (id: number, active: boolean): Promise<MaterialDetail> =>
  api<MaterialDetail>(`/materials/${id}/active`, json('PATCH', { active }))

/** A random UUID. crypto.randomUUID() is missing on pages served without HTTPS. */
export function newClientId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** How long a new inspection waits for the server before it is kept for later. */
const CHECK_TIMEOUT_MS = 8000

/** A production month as the server takes it, "YYYY-MM". */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

export interface CheckContext {
  /** Shown in the list of inspections that wait for a connection. */
  materialName: string
  /** The signed-in user, who carried out the inspection. */
  inspector: { id: number; name: string }
}

/**
 * Records an inspection. A "Discarded" inspection also deactivates the
 * material, and a repair puts it back into use.
 *
 * If the server cannot be reached, or does not answer within a few seconds,
 * the inspection is kept on the device and sent later (see offline/sync.ts);
 * the result then has `queued: true`. `clientId` names the inspection, e.g. to
 * drop it from the outbox again before it was sent. Every inspection carries a client ID,
 * so one that did reach the server before the connection broke is not stored
 * a second time.
 */
export async function addCheck(
  materialId: number,
  input: CheckInput,
  context: CheckContext,
): Promise<{ queued: boolean; clientId: string }> {
  const organization = organizationId
  if (organization === null) throw new Error('addCheck needs an organization')

  const check: PendingCheck = {
    client_id: input.client_id ?? newClientId(),
    user_id: context.inspector.id,
    organization_id: organization,
    material_id: materialId,
    material_name: context.materialName,
    result: input.result,
    ...(input.note ? { note: input.note } : {}),
    ...(input.repair ? { repair: true } : {}),
    // Parts only go with a repair; the server turns them down otherwise.
    ...(input.repair && input.parts?.length
      ? {
          // A month the server would turn down would keep the repair from ever arriving.
          parts: input.parts.map(({ id, name, production_date }) =>
            production_date && MONTH.test(production_date) ? { id, name, production_date } : { id, name },
          ),
        }
      : {}),
    // The moment of the inspection, not the moment it reaches the server.
    date: input.date ?? new Date().toISOString(),
    checked_by_name: context.inspector.name,
    created_at: new Date().toISOString(),
  }

  // The native app's requests cannot be aborted, so the wait ends on its own
  // clock. A request that still gets through afterwards does no harm: the
  // server knows the client ID when the inspection is sent again.
  const abort = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => {
      abort.abort()
      resolve('timeout')
    }, CHECK_TIMEOUT_MS)
  })
  try {
    const outcome = await Promise.race([sendCheck(check, abort.signal), timeout])
    if (outcome !== 'timeout') return { queued: false, clientId: check.client_id }
  } catch (err) {
    const aborted = err instanceof DOMException && err.name === 'AbortError'
    if (!aborted && !(err instanceof OfflineError)) throw err
  } finally {
    clearTimeout(timer)
  }
  await queueCheck(check)
  return { queued: true, clientId: check.client_id }
}

/** What the server did with a scanned tag, see scanCheck. */
export type ScanCheckAnswer =
  /** The inspection is stored. `material` is the gear as it was before. */
  | { status: 'recorded'; material: MaterialDetail }
  /** No gear carries the tag. */
  | { status: 'missing' }
  /** The gear is deactivated; nothing was stored. */
  | { status: 'inactive'; material: MaterialDetail }
  /** The gear has active group mates; nothing was stored, the caller asks. */
  | { status: 'group'; material: MaterialDetail }

/**
 * Finds the gear that carries a tag and records an inspection for it, in one
 * request. Scanning many pieces in a row used to cost a search and then the
 * inspection for every piece, one after the other.
 *
 * Only for a device with nothing waiting to be sent: the server does not
 * know inspections that are still on the device. Rejects with an
 * OfflineError when the server is not reached or does not answer within a
 * few seconds; the caller then takes the way that works without it, with
 * the same `clientId`, so an inspection that did get through is not stored
 * twice.
 */
export async function scanCheck(
  tagId: string,
  input: { result: CheckResult; date: string },
  clientId: string,
): Promise<ScanCheckAnswer> {
  const abort = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => {
      abort.abort()
      resolve('timeout')
    }, CHECK_TIMEOUT_MS)
  })
  try {
    const sent = request('/scans', {
      ...json('POST', {
        tag_id: tagId,
        result: input.result,
        date: input.date,
        client_id: clientId,
        sent_at: new Date().toISOString(),
      }),
      signal: abort.signal,
    }).then((res) => res.json() as Promise<ScanCheckAnswer>)
    // Whatever happens to the request after the wait ended is of no interest.
    sent.catch(() => undefined)
    const answer = await Promise.race([sent, timeout])
    if (answer === 'timeout') throw new OfflineError()
    return answer
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw new OfflineError()
    throw err
  } finally {
    clearTimeout(timer)
  }
}

/** Sends an inspection to the server. Safe to repeat for the same inspection. */
export async function sendCheck(check: PendingCheck, signal?: AbortSignal): Promise<void> {
  // sent_at is this device's clock right now: the server uses it to take a
  // wrong clock out of the date, so it must not be stored with the check.
  const body = {
    result: check.result,
    note: check.note,
    repair: check.repair,
    parts: check.parts?.map((p) => p.id),
    // The names keep a part the type no longer has while this waited.
    part_names: check.parts?.map((p) => p.name),
    part_production_dates: check.parts?.map((p) => p.production_date ?? ''),
    date: check.date,
    client_id: check.client_id,
    sent_at: new Date().toISOString(),
  }
  await request(
    `/materials/${check.material_id}/checks`,
    { ...json('POST', body), signal },
    check.organization_id,
  )
}

/**
 * The gear with this tag as the device last stored it, or null. It answers
 * at once, without the server, so a scan can open the page right away; the
 * stored list may be out of date, which is why callers ask the server too.
 */
export async function findStoredMaterialByTag(tagId: string): Promise<MaterialSummary | null> {
  const organization = organizationId
  if (organization === null) return null
  try {
    const snapshot = await loadGear(organization)
    const [match] = searchLocally(snapshot?.items ?? [], { tagId, limit: 1 }, undefined)
    return match ? withPending(match, organization) : null
  } catch {
    return null
  }
}

/**
 * A piece of gear as the device has it: the page as it was last opened,
 * else its row of the stored gear list (then `history_missing` is set), else
 * null. Shown while the server is still answering.
 */
export async function getStoredMaterial(id: number): Promise<MaterialDetail | null> {
  const organization = organizationId
  if (organization === null) return null
  try {
    const page = await read<string>(RESPONSES, responseKey(`/materials/${id}`))
    if (page !== undefined) return detailWithPending(parse<MaterialDetail>(page), organization)
    const row = (await loadGear(organization))?.items.find((m) => m.id === id)
    return row ? detailWithPending(detailFromSummary(row), organization) : null
  } catch {
    return null
  }
}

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
  const data = await api<{ [K in keyof Statistics]: Statistics[K] | null }>(`/statistics?${params}`)
  return {
    summary: data.summary ?? [],
    detailed: data.detailed ?? [],
    open: data.open ?? [],
    repairs: data.repairs ?? [],
    first_check_date: data.first_check_date ?? null,
  }
}

/**
 * A column of the PDF report. Tag, name and type are in all its tables;
 * date, result and inspector only in the table of inspections.
 */
export type ReportColumn = 'tag' | 'name' | 'type' | 'date' | 'result' | 'inspector'

/** The columns of the PDF report as it always was. */
export const DEFAULT_REPORT_COLUMNS: ReportColumn[] = ['tag', 'name', 'type', 'date', 'result']

/** What the PDF report contains. */
export interface PdfOptions {
  /** Only these material types; empty for all. */
  typeIds: number[]
  /** Only gear in these collections; empty or absent for all. */
  collectionIds?: number[]
  /** The gear inspected in the range. */
  checked: boolean
  /** The gear in use that was not inspected in the range. */
  open: boolean
  /** The gear repaired in the range, with how often and which parts. */
  repairs?: boolean
  /** The columns; absent for DEFAULT_REPORT_COLUMNS. */
  columns?: ReportColumn[]
  /** The notes and replaced parts below the inspections; on when absent. */
  notes?: boolean
  /**
   * The signature at the end: the sign-offs of the inspections, else empty
   * fields to sign by hand. On when absent.
   */
  signature?: boolean
}

/** Downloads the inspection report for the date range as a PDF. */
export async function exportPdf(startDate: string, endDate: string, title: string, options: PdfOptions): Promise<Blob> {
  const params = new URLSearchParams({ start_date: startDate, end_date: endDate, title })
  if (options.typeIds.length > 0) params.set('types', options.typeIds.join(','))
  if (options.collectionIds?.length) params.set('collections', options.collectionIds.join(','))
  const sections = [options.checked && 'checked', options.open && 'open', options.repairs && 'repairs'].filter(Boolean)
  params.set('sections', sections.join(',') || 'checked')
  if (options.columns?.length) params.set('columns', options.columns.join(','))
  if (options.notes === false) params.set('notes', 'off')
  if (options.signature === false) params.set('signature', 'off')
  return (await request(`/export/pdf?${params}`)).blob()
}

export interface CsvImport {
  file: File
  materialTypeId: number
  /** Puts all imported gear into this collection. */
  collectionId?: number
}

/** Imports gear from a semicolon-separated CSV file. */
export function importCsv({ file, materialTypeId, collectionId }: CsvImport): Promise<ImportResult> {
  const body = new FormData()
  body.set('file', file)
  body.set('material_type_id', String(materialTypeId))
  if (collectionId) body.set('collection_id', String(collectionId))
  return api<ImportResult>('/import/csv', { method: 'POST', body })
}

export interface BulkUpdate {
  /** UUIDs of the gear to change. */
  uuids: string[]
  material_type_id?: number
  production_date?: string
  info?: string
  /** 0 takes the gear out of its collection. */
  collection_id?: number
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

/** The logo of the current organization as a PNG; null when it has none. */
export async function getOrganizationLogo(): Promise<Blob | null> {
  try {
    return await (await request('/organization/logo')).blob()
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null
    throw err
  }
}

/**
 * Sets the logo the PDF reports print. Rejects with an ApiError 415 for
 * files that are no PNG, JPEG or GIF, 413 above 2 MB. Admins.
 */
export async function uploadOrganizationLogo(logo: Blob): Promise<OrganizationLogo> {
  const body = new FormData()
  body.append('logo', logo, 'logo.png')
  return (await (await request('/organization/logo', { method: 'PUT', body })).json()) as OrganizationLogo
}

/** Removes the logo of the PDF reports. Admins. */
export const deleteOrganizationLogo = (): Promise<void> => api<void>('/organization/logo', { method: 'DELETE' })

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

/**
 * Imports gear from a semicolon-separated CSV file, with the day the gear is
 * recorded as created (`created_at`, RFC 3339). Without it the server takes
 * the current time.
 */
export function importCsvAt({ file, materialTypeId, collectionId, createdAt }: CsvImport & { createdAt?: string }): Promise<ImportResult> {
  const body = new FormData()
  body.set('file', file)
  body.set('material_type_id', String(materialTypeId))
  if (collectionId) body.set('collection_id', String(collectionId))
  if (createdAt) body.set('created_at', createdAt)
  return api<ImportResult>('/import/csv', { method: 'POST', body })
}

/**
 * Imports the inventory export of Scannable. New material types get
 * `checkIntervalDays` (0 for none) unless the catalog has an interval for
 * them. A dry run only tells what would happen. Admins only.
 */
export function importScannable({
  file,
  checkIntervalDays,
  dryRun,
}: {
  file: File
  checkIntervalDays: number
  dryRun: boolean
}): Promise<ScannableResult> {
  const body = new FormData()
  body.set('file', file)
  body.set('check_interval_days', String(checkIntervalDays))
  body.set('dry_run', String(dryRun))
  return api<ScannableResult>('/import/scannable', { method: 'POST', body })
}

// Collections (#2)

export const listCollections = async (): Promise<Collection[]> =>
  (await api<Collection[] | null>('/collections')) ?? []

export const createCollection = (input: CollectionInput): Promise<Collection> =>
  api<Collection>('/collections', json('POST', input))

export const updateCollection = (id: number, input: CollectionInput): Promise<Collection> =>
  api<Collection>(`/collections/${id}`, json('PUT', input))

export const deleteCollection = (id: number): Promise<void> =>
  api<void>(`/collections/${id}`, { method: 'DELETE' })

export const orderCollections = (ids: number[]): Promise<void> =>
  api<void>('/collections/order', json('POST', { ids }))

// Platform invitations and password links (public parts, #6)

/** What a platform invitation is for, or null if it is unknown, used, revoked or expired. */
export async function lookupPlatformInvitation(token: string): Promise<PlatformInvitationInfo | null> {
  const res = await fetch(apiUrl(`/platform-invitations/lookup?token=${encodeURIComponent(token)}`))
  return res.ok ? ((await res.json()) as PlatformInvitationInfo) : null
}

/** For a signed-in user: takes over the right to create organizations if the link carries it. */
export const acceptPlatformInvitation = (token: string): Promise<{ can_create_organizations: boolean }> =>
  api<{ can_create_organizations: boolean }>('/platform-invitations/accept', json('POST', { token }))

/** Whose password a link sets, or null if it is unknown, used or expired. */
export async function lookupPasswordReset(token: string): Promise<PasswordResetInfo | null> {
  const res = await fetch(apiUrl(`/password-reset/lookup?token=${encodeURIComponent(token)}`))
  return res.ok ? ((await res.json()) as PasswordResetInfo) : null
}

/** Sets a new password with a one-time link and ends all sessions of that user. */
export async function resetPassword(token: string, password: string): Promise<void> {
  const res = await fetch(apiUrl('/password-reset'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password }),
  })
  if (!res.ok) throw await toError(res)
}
