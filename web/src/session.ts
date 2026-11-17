// The signed-in user and the organization they are working in. Pages read it
// with useSession() to show only what the user's role allows. The server
// enforces the same rules; hiding buttons is a courtesy, not the protection.

import { createContext, useContext } from 'react'
import type { Me, Role, UserOrganization } from './types'

const rank: Record<Role, number> = { viewer: 1, inspector: 2, admin: 3, owner: 4 }

/** Whether `role` is at least `minimum`. */
export const roleAtLeast = (role: Role, minimum: Role): boolean => rank[role] >= rank[minimum]

/** The signed-in user, available on every page behind the login. */
export interface Account {
  me: Me
  /** Loads user and organizations again, e.g. after joining or leaving one. */
  reload: () => Promise<void>
  signOut: () => void
}

/** The account plus the organization of the current page (#/o/:org/...). */
export interface Session extends Account {
  organization: UserOrganization
  /** Whether the user's role here is at least `minimum`. */
  can: (minimum: Role) => boolean
  /**
   * The route of a page in this organization, for href={link(...)} and
   * navigate(): path('/material/12') → "/o/3/material/12".
   */
  path: (sub: string) => string
}

const AccountContext = createContext<Account | null>(null)
const SessionContext = createContext<Session | null>(null)

export const AccountProvider = AccountContext.Provider
export const SessionProvider = SessionContext.Provider

/** The current organization's session. Only inside #/o/:org/... pages. */
export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession must be used inside a SessionProvider')
  return session
}

/** The signed-in user. On every page behind the login. */
export function useAccount(): Account {
  const account = useContext(AccountContext)
  if (!account) throw new Error('useAccount must be used inside an AccountProvider')
  return account
}

/** The session if the page belongs to an organization, else null. */
export const useOptionalSession = (): Session | null => useContext(SessionContext)
