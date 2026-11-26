// Calls of the instance admin area at #/admin. The server checks the admin
// level on every call; the UI only hides what the level does not allow.

import { api, ApiError } from './api'
import type {
  AdminEvent,
  AdminOrganization,
  AdminUser,
  InstanceOverview,
  InstanceSettings,
  PasswordLink,
  PlatformInvitation,
  PlatformInvitationInput,
  UserRights,
} from './types'

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export const getOverview = (): Promise<InstanceOverview> => api<InstanceOverview>('/admin/overview')

export const listAdminUsers = (q = ''): Promise<AdminUser[]> =>
  api<AdminUser[]>(`/admin/users${q ? `?q=${encodeURIComponent(q)}` : ''}`)

export const setUserRights = (id: number, rights: UserRights): Promise<void> =>
  api<void>(`/admin/users/${id}/rights`, json('PUT', rights))

export const createPasswordLink = (id: number): Promise<PasswordLink> =>
  api<PasswordLink>(`/admin/users/${id}/password-link`, { method: 'POST' })

export const userAction = (id: number, action: 'logout' | 'disable' | 'enable'): Promise<void> =>
  api<void>(`/admin/users/${id}/${action}`, { method: 'POST' })

export const deleteAdminUser = (id: number): Promise<void> =>
  api<void>(`/admin/users/${id}`, { method: 'DELETE' })

export const listPlatformInvitations = (): Promise<PlatformInvitation[]> =>
  api<PlatformInvitation[]>('/admin/platform-invitations')

export const createPlatformInvitation = (input: PlatformInvitationInput): Promise<PlatformInvitation> =>
  api<PlatformInvitation>('/admin/platform-invitations', json('POST', input))

export const revokePlatformInvitation = (id: number): Promise<void> =>
  api<void>(`/admin/platform-invitations/${id}`, { method: 'DELETE' })

export const listAdminOrganizations = (): Promise<AdminOrganization[]> =>
  api<AdminOrganization[]>('/admin/organizations')

export const setOrganizationOwner = (id: number, userId: number): Promise<void> =>
  api<void>(`/admin/organizations/${id}/owner`, json('PUT', { user_id: userId }))

export const deleteAdminOrganization = (id: number, confirmName: string): Promise<void> =>
  api<void>(`/admin/organizations/${id}`, json('DELETE', { confirm_name: confirmName }))

export interface EventFilter {
  user_id?: number
  organization_id?: number
  limit?: number
  before_id?: number
}

export function listEvents(filter: EventFilter = {}): Promise<AdminEvent[]> {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filter)) {
    if (value !== undefined) params.set(key, String(value))
  }
  const query = params.toString()
  return api<AdminEvent[]>(`/admin/events${query ? `?${query}` : ''}`)
}

export const getSettings = (): Promise<InstanceSettings> => api<InstanceSettings>('/admin/settings')

export const saveSettings = (settings: InstanceSettings): Promise<InstanceSettings> =>
  api<InstanceSettings>('/admin/settings', json('PUT', settings))

/** Links handed out from the admin area; the pages behind them live elsewhere. */
export const passwordLinkUrl = (token: string): string =>
  `${location.origin}${location.pathname}#/passwort/${token}`

export const platformInvitationUrl = (token: string): string =>
  `${location.origin}${location.pathname}#/plattform-einladung/${token}`

/** The JSON body of a refused call, if the server sent one. */
export function errorBody<T>(err: unknown): T | null {
  if (!(err instanceof ApiError)) return null
  try {
    return JSON.parse(err.message) as T
  } catch {
    return null
  }
}

/** A sentence for a refused admin call. */
export function explainAdminError(err: unknown, fallback = 'Die Aktion ist fehlgeschlagen.'): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return 'Dafür fehlt dir die Berechtigung.'
    if (err.status === 409) {
      const body = errorBody<{ error?: string }>(err)
      return body?.error || err.message || 'Eine Schutzregel verhindert das, z. B. der letzte Administrator.'
    }
    if (err.status === 501) return 'Diese Funktion ist auf dem Server noch nicht verfügbar.'
  }
  return fallback
}
