// Calls for sign-offs (Abnahmen). Members prepare, list, sign and withdraw
// them inside the organization; the holder of a link looks it up and signs
// without signing in.

import { api, ApiError, request } from './api'
import { apiUrl } from './server'
import type { SignOff, SignOffDetail, SignOffInput, SignOffLookup, SignOffSignInput } from './types'

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

/**
 * Prepares a sign-off (inspectors). The answer carries the token once.
 * Rejects with ApiError 422 when the selection holds no inspection.
 */
export const createSignOff = (input: SignOffInput): Promise<SignOff> =>
  api<SignOff>('/sign-offs', json('POST', input))

/** Signed sign-offs and unsigned ones whose link still works, newest first. */
export const listSignOffs = async (): Promise<SignOff[]> => (await api<SignOff[] | null>('/sign-offs')) ?? []

export const getSignOff = (id: number): Promise<SignOffDetail> => api<SignOffDetail>(`/sign-offs/${id}`)

/** Withdraws an unsigned sign-off (inspectors). ApiError 409 when it is signed. */
export const withdrawSignOff = (id: number): Promise<void> => api<void>(`/sign-offs/${id}`, { method: 'DELETE' })

/** Signs with the member's own account (inspectors). ApiError 409 when it is signed already. */
export const signAsMember = (id: number, input: SignOffSignInput): Promise<SignOff> =>
  api<SignOff>(`/sign-offs/${id}/sign`, json('POST', input))

/** The PDF of a signed sign-off. ApiError 409 while it is unsigned. */
export const signOffPdf = async (id: number): Promise<Blob> => (await request(`/sign-offs/${id}/pdf`)).blob()

/** The link an external inspector opens to sign. */
export const signOffLinkUrl = (token: string): string => `${location.origin}${location.pathname}#/abnahme/${token}`

/**
 * What a sign-off link covers, without signing in. null when the link is
 * unknown, used or expired. Rejects with ApiError for other refusals and
 * with a TypeError when the server cannot be reached.
 */
export async function lookupSignOffLink(token: string): Promise<SignOffLookup | null> {
  const res = await fetch(apiUrl(`/sign-off-links/lookup?token=${encodeURIComponent(token)}`))
  if (res.status === 404) return null
  if (!res.ok) throw new ApiError(res.status, await res.text())
  return (await res.json()) as SignOffLookup
}

/**
 * Signs through the link, without signing in. Rejects with ApiError 404 when
 * the link is unknown, used or expired, 400 when the input is refused.
 */
export async function signSignOffLink(token: string, input: SignOffSignInput): Promise<void> {
  const res = await fetch(apiUrl('/sign-off-links/sign'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, token }),
  })
  if (!res.ok) throw new ApiError(res.status, await res.text())
}
