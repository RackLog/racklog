import { useEffect, useMemo, type ReactNode } from 'react'
import { setOrganization } from '../api'
import { AccountPage } from '../pages/Account'
import { AdminArea } from '../pages/admin/AdminArea'
import { Organizations } from '../pages/Organizations'
import { legacyRedirect, navigate, orgPath, parseOrgPath, useRoute } from '../route'
import { roleAtLeast, SessionProvider, useAccount, type Session } from '../session'
import type { Me } from '../types'
import { applyTheme, LoadingIndicator } from '../ui'
import { refreshGear } from '../offline/sync'
import { forgetMultiLogExcept, multiOwner } from '../pages/multi/store'
import { AppShell } from './AppShell'
import { JoinInvitation } from './JoinInvitation'
import { JoinPlatform } from './JoinPlatform'
import { lastOrganization, rememberOrganization } from './lastOrganization'
import { OrgPage } from './OrgPages'
import { NoAccess, NotFound } from './StatusPages'

/** The organization to open when the URL does not name one. */
function preferredOrganization(me: Me): number | null {
  const last = lastOrganization()
  if (me.organizations.some((o) => o.id === last)) return last
  return me.organizations[0]?.id ?? null
}

/** Where a path has to go instead, or null if it is fine as it is. */
function redirectFor(path: string, me: Me): string | null {
  if (path === '/') {
    // With many organizations, the overview of all of them is the better start.
    const count = me.organizations.length
    const preferred = preferredOrganization(me)
    return count === 0 || count > 3 || preferred === null
      ? '/organisationen'
      : orgPath(preferred, '/uebersicht')
  }

  const org = parseOrgPath(path)
  if (org && (org.sub === '' || org.sub === '/') && !Number.isNaN(org.orgId)) {
    return orgPath(org.orgId, '/uebersicht')
  }

  const preferred = preferredOrganization(me)
  const legacy = legacyRedirect(path, preferred ?? 0)
  if (legacy) return preferred === null ? '/organisationen' : legacy
  return null
}

function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to])
  return null
}

/** Every signed-in page, chosen by the URL. */
export function AppRoutes({
  invitation,
  platformInvitation = null,
}: {
  invitation: string | null
  platformInvitation?: string | null
}) {
  const account = useAccount()
  const { me } = account
  const path = useRoute()
  const org = parseOrgPath(path)
  const organization = org ? (me.organizations.find((o) => o.id === org.orgId) ?? null) : null

  // The API client must know the organization before any page loads its
  // data, and child effects run before this component's effects. Setting it
  // during render is safe because it is idempotent.
  if (organization) setOrganization(organization.id)

  const color = organization?.color ?? null
  useEffect(() => applyTheme(color), [color])

  const organizationId = organization?.id
  useEffect(() => {
    if (organizationId === undefined) return
    rememberOrganization(organizationId)
    // The Multimodus log belongs to the organization it was made in.
    forgetMultiLogExcept(multiOwner(me.user.id, organizationId))
    // Copies the gear list to the device, so scanning and searching also
    // work where there is no connection.
    refreshGear(true)
  }, [organizationId, me.user.id])

  const session = useMemo<Session | null>(
    () =>
      organization
        ? {
            ...account,
            organization,
            can: (minimum) => roleAtLeast(organization.role, minimum),
            path: (sub) => orgPath(organization.id, sub),
          }
        : null,
    [account, organization],
  )

  const outside = (content: ReactNode) => (
    <AppShell organization={null} sub="">
      {content}
    </AppShell>
  )

  if (invitation) return outside(<JoinInvitation token={invitation} />)
  if (platformInvitation) return outside(<JoinPlatform token={platformInvitation} />)

  const redirect = redirectFor(path, me)
  if (redirect) return <Redirect to={redirect} />

  if (path === '/organisationen') return outside(<Organizations />)
  if (path === '/konto') return outside(<AccountPage />)
  // The instance admin area; AdminArea checks me.admin_level itself.
  if (path === '/admin' || path.startsWith('/admin/')) return outside(<AdminArea path={path} />)

  if (org) {
    if (!session || !organization) return outside(<NoAccess />)
    return (
      <SessionProvider value={session}>
        <AppShell organization={organization} sub={org.sub}>
          <OrgPage key={organization.id} sub={org.sub} />
        </AppShell>
      </SessionProvider>
    )
  }

  return outside(<NotFound />)
}

/** Shown while the user's data loads. */
export function ShellLoading() {
  return (
    <div className="app-loading">
      <LoadingIndicator size={64} />
    </div>
  )
}
