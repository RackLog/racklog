import { useState, type ReactNode } from 'react'
import { link } from '../route'
import { useAccount, useOptionalSession } from '../session'
import type { UserOrganization } from '../types'
import { Icon, IconButton, NavigationBar, NavigationRail, TopAppBar, type NavigationItem } from '../ui'
import { AccountMenu } from './AccountMenu'
import {
  allowed,
  BAR_SECTIONS,
  DESTINATIONS,
  MORE_SECTIONS,
  RAIL_SECTIONS,
  sectionOf,
  type Section,
} from './destinations'
import { MoreSheet } from './MoreSheet'
import { OrgSwitcher } from './OrgSwitcher'
import { ScanAction, ScanHost } from './ScanAction'
import { SyncStatus } from './SyncStatus'
import { useMediaQuery, WIDE_QUERY } from './useMediaQuery'
import './shell.css'
import './InstanceNotice.css'

export interface AppShellProps {
  /** The organization of the page, or null for pages outside organizations. */
  organization: UserOrganization | null
  /** The path inside the organization, e.g. "/material/12"; "" outside. */
  sub: string
  children: ReactNode
}

/** Sections on which phones show the floating "Scannen" button (bulk edit scans on its own). */
const FAB_SECTIONS: Section[] = ['uebersicht', 'material']

/**
 * The frame around every signed-in page. Phones: top app bar, content,
 * bottom navigation bar and the scan FAB. From 600 px: navigation rail with
 * the scan FAB on top and the account at the bottom.
 */
export function AppShell({ organization, sub, children }: AppShellProps) {
  const wide = useMediaQuery(WIDE_QUERY)
  const session = useOptionalSession()
  const { me } = useAccount()
  const [moreOpen, setMoreOpen] = useState(false)
  const section = sectionOf(sub)
  const inOrg = organization !== null && session !== null

  function item(s: Section): NavigationItem {
    const destination = DESTINATIONS[s]
    return {
      key: s,
      label: destination.label,
      icon: destination.icon,
      href: link(session ? session.path(`/${s}`) : '/'),
      active: section === s,
    }
  }

  const switcher = <OrgSwitcher current={organization} sub={sub} />

  if (wide) {
    return (
      <div className={inOrg ? 'app app-wide has-rail' : 'app app-wide'}>
        {inOrg && (
          <NavigationRail
            key="rail"
            label="Bereiche"
            fab={<ScanAction variant="compact" />}
            items={RAIL_SECTIONS.filter((s) => allowed(s, organization.role)).map(item)}
            bottom={<AccountMenu />}
          />
        )}
        <div key="body" className="app-body">
          <TopAppBar title={switcher} trailing={inOrg ? undefined : <AccountMenu />} />
          <main className="app-main">
            <InstanceNotice text={me.instance_notice} />
            <SyncStatus />
            {children}
          </main>
        </div>
        {inOrg && <ScanHost key="scan" />}
      </div>
    )
  }

  const moreActive = section !== null && MORE_SECTIONS.includes(section)
  // The Multimodus is a focused work screen: on phones it gets the whole
  // height, with a way back instead of the navigation bar.
  const focused = inOrg && sub === '/multi'
  const withBar = inOrg && !focused

  return (
    <div className={withBar ? 'app app-phone has-bar' : 'app app-phone'}>
      {/* The same wrapper and keys as the wide layout: turning the phone then
          rearranges the frame and keeps the page, with its open dialogs. */}
      <div key="body" className="app-body">
        <TopAppBar
          title={switcher}
          leading={
            focused ? (
              <IconButton icon="arrow-back" label="Zurück zum Material" href={link(session.path('/material'))} />
            ) : undefined
          }
          trailing={<AccountMenu />}
        />
        <main className="app-main">
          <InstanceNotice text={me.instance_notice} />
          <SyncStatus />
          {children}
        </main>
      </div>
      {inOrg && <ScanHost key="scan" />}
      {inOrg && section && FAB_SECTIONS.includes(section) && sub !== '/material/aendern' && (
        <div key="fab" className="app-fab-slot">
          <ScanAction variant="extended" />
        </div>
      )}
      {withBar && (
        <>
          <NavigationBar
            label="Bereiche"
            items={[
              ...BAR_SECTIONS.map(item),
              {
                key: 'more',
                label: 'Mehr',
                icon: 'menu',
                active: moreActive,
                onClick: () => setMoreOpen(true),
              },
            ]}
          />
          <MoreSheet open={moreOpen} current={section} onClose={() => setMoreOpen(false)} />
        </>
      )}
    </div>
  )
}

/** The notice the instance admins set for everyone; hidden when empty. */
function InstanceNotice({ text }: { text: string }) {
  if (!text.trim()) return null
  return (
    <div className="instance-notice" role="status">
      <Icon name="info" size={20} />
      <span>{text}</span>
    </div>
  )
}
