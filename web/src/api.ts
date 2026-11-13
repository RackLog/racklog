// Client for the RackLog API.
//
// The access token lives in memory only. The backend also sets an HttpOnly
// refresh-token cookie on login, which restoreSession() uses to get a new
// access token after a reload or when the old one has expired.

import type { Mandate, MaterialType, MaterialTypeInput } from './types'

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
  if (init.body !== undefined) headers.set('Content-Type', 'application/json')
  return fetch(`/api${path}`, { ...init, headers })
}

/** Calls an authenticated endpoint, e.g. api<Mandate[]>('/mandats'). */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res = await send(path, init)

  if (res.status === 401 && (await restoreSession())) {
    res = await send(path, init)
  }
  if (res.status === 401) {
    accessToken = null
    onSessionLost?.()
  }
  if (!res.ok) throw await toError(res)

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
