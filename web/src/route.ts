// Minimal routing through the URL hash, e.g. #/o/3/material/12. It needs no
// server support, and the browser's back button works. The organization is
// part of the path, so links can be shared and history crosses organizations.

import { useSyncExternalStore } from 'react'

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

const currentHash = (): string => window.location.hash.replace(/^#/, '') || '/'

/** Splits "/o/3/material?neu=ABC" into path and query. */
function split(hash: string): [string, string] {
  const index = hash.indexOf('?')
  return index < 0 ? [hash, ''] : [hash.slice(0, index), hash.slice(index + 1)]
}

/** The current path without query, e.g. "/o/3/material/12". Re-renders when it changes. */
export function useRoute(): string {
  return useSyncExternalStore(subscribe, () => split(currentHash())[0] || '/')
}

/** The query of the current route, e.g. "neu=ABC" for "#/o/3/material?neu=ABC". */
export function useRouteQuery(): string {
  return useSyncExternalStore(subscribe, () => split(currentHash())[1])
}

/**
 * Goes to `path`. With `replace`, the current history entry is replaced, so
 * redirects do not trap the back button.
 */
export function navigate(path: string, { replace = false }: { replace?: boolean } = {}): void {
  if (replace) {
    const url = `${window.location.pathname}${window.location.search}#${path}`
    window.history.replaceState(window.history.state, '', url)
    // replaceState does not fire hashchange, so tell the subscribers.
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } else {
    window.location.hash = path
  }
}

/** Turns a path into a link target: href={link('/konto')}. */
export const link = (path: string): string => `#${path}`

/**
 * Matches a path against a pattern with ":name" placeholders and returns the
 * values, or null. match('/o/:org/material/:id', '/o/3/material/12')
 * → { org: '3', id: '12' }. A query on the path is ignored.
 */
export function match(pattern: string, path: string): Record<string, string> | null {
  const wanted = pattern.split('/').filter(Boolean)
  const actual = split(path)[0].split('/').filter(Boolean)
  if (wanted.length !== actual.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < wanted.length; i++) {
    if (wanted[i].startsWith(':')) params[wanted[i].slice(1)] = decodeURIComponent(actual[i])
    else if (wanted[i] !== actual[i]) return null
  }
  return params
}

/** The path of a page inside an organization: orgPath(3, '/material/12') → "/o/3/material/12". */
export function orgPath(orgId: number, sub: string): string {
  const rest = sub === '' || sub === '/' ? '/uebersicht' : sub.startsWith('/') ? sub : `/${sub}`
  return `/o/${orgId}${rest}`
}

/**
 * Splits an organization path into the organization ID and the rest:
 * "/o/3/material/12" → { orgId: 3, sub: "/material/12" }, else null.
 */
export function parseOrgPath(path: string): { orgId: number; sub: string } | null {
  const found = /^\/o\/([^/]+)(\/.*)?$/.exec(split(path)[0])
  if (!found) return null
  const orgId = Number(found[1])
  return { orgId: Number.isInteger(orgId) && orgId > 0 ? orgId : NaN, sub: found[2] ?? '' }
}

/** Sections that lived at the top level before organizations were in the URL. */
const LEGACY_SECTIONS = ['material', 'typen', 'import', 'auswertung', 'team']

/**
 * For an old link like "/material/12", the same page inside the organization
 * `orgId`; null for any other path.
 */
export function legacyRedirect(path: string, orgId: number): string | null {
  const [plain, query] = split(path)
  const section = plain.split('/')[1]
  if (!LEGACY_SECTIONS.includes(section)) return null
  return orgPath(orgId, plain) + (query ? `?${query}` : '')
}
