// The signed-in user and the organization they are working in. Pages read it
// with useSession() to show only what the user's role allows. The server
// enforces the same rules; hiding buttons is a courtesy, not the protection.

import { createContext, useContext } from 'react'
import type { Me, Role, UserOrganization } from './types'

const rank: Record<Role, number> = { viewer: 1, inspector: 2, admin: 3, owner: 4 }

/** Whether `role` is at least `minimum`. */
export const roleAtLeast = (role: Role, minimum: Role): boolean => rank[role] >= rank[minimum]

export interface Session {
  me: Me
  organization: UserOrganization
  /** Whether the user's role here is at least `minimum`. */
  can: (minimum: Role) => boolean
  /** Loads user and organizations again, e.g. after joining or leaving one. */
  reload: () => Promise<void>
}

const SessionContext = createContext<Session | null>(null)

export const SessionProvider = SessionContext.Provider

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession must be used inside a SessionProvider')
  return session
}
