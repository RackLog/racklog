import { useState } from 'react'
import { createPortal } from 'react-dom'
import { getOverview } from '../api'
import { roleLabel } from '../format'
import { link, orgPath } from '../route'
import { useAccount } from '../session'
import type { UserOrganization } from '../types'
import { Avatar, Icon, Menu, type MenuEntry } from '../ui'
import { switchTarget } from './destinations'
import { NewOrganizationDialog } from './NewOrganizationDialog'
import './OrgSwitcher.css'

export interface OrgSwitcherProps {
  /** The organization of the current page, or null outside organizations. */
  current: UserOrganization | null
  /** The current path inside the organization, e.g. "/material/12". */
  sub: string
}

/**
 * The organization's avatar and name in the top app bar. It opens a menu to
 * switch to another organization, to see all of them, or to create one.
 * Opening it fetches the overdue counts, so the menu shows where something
 * needs doing; until they arrive (or if they fail) it works without them.
 */
export function OrgSwitcher({ current, sub }: OrgSwitcherProps) {
  const { me } = useAccount()
  const [creating, setCreating] = useState(false)
  const [overdue, setOverdue] = useState<Map<number, number>>(new Map())

  function refreshCounts() {
    if (me.organizations.length < 2) return
    getOverview()
      .then((list) => setOverdue(new Map(list.map((o) => [o.id, o.stats.overdue]))))
      .catch(() => undefined)
  }

  const items: MenuEntry[] = [
    ...(me.organizations.length > 0 ? [{ heading: 'Deine Organisationen' }] : []),
    ...me.organizations.map((o): MenuEntry => {
      const count = overdue.get(o.id) ?? 0
      return {
        key: `org-${o.id}`,
        label: o.name,
        supporting: roleLabel[o.role],
        leading: <Avatar name={o.name} color={o.color} shape="square" size="sm" decorative />,
        trailing:
          count > 0 ? (
            <span className="org-switcher-overdue">
              <Icon name="warning" size={14} filled />
              {count}
              <span className="visually-hidden"> überfällig</span>
            </span>
          ) : undefined,
        href: link(orgPath(o.id, switchTarget(sub, o.role))),
        selected: o.id === current?.id,
      }
    }),
    ...(me.organizations.length > 0 ? ['divider' as const] : []),
    {
      key: 'all',
      label: 'Alle Organisationen',
      supporting: me.organizations.length > 1 ? 'Mit Kennzahlen, Dringendes zuerst' : undefined,
      icon: 'apartment',
      href: link('/organisationen'),
    },
    ...(me.can_create_organization
      ? [{ key: 'new', label: 'Neue Organisation', icon: 'add' as const, onSelect: () => setCreating(true) }]
      : []),
  ]

  return (
    <>
      <Menu
        label="Organisation wechseln"
        items={items}
        trigger={(props) => (
          <button
            type="button"
            className="org-switcher"
            {...props}
            onClick={() => {
              if (!props['aria-expanded']) refreshCounts()
              props.onClick()
            }}
            onKeyDown={(event) => {
              if (!props['aria-expanded'] && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                refreshCounts()
              }
              props.onKeyDown(event)
            }}
          >
            {current ? (
              <Avatar name={current.name} color={current.color} shape="square" decorative />
            ) : (
              <span className="org-switcher-brand" aria-hidden="true">
                <Icon name="apartment" />
              </span>
            )}
            <span className="org-switcher-text">
              <span className="org-switcher-name">{current?.name ?? 'RackLog'}</span>
              <span className="org-switcher-role">
                {current ? roleLabel[current.role] : 'Organisation wählen'}
              </span>
            </span>
            <Icon name="expand-more" size={20} className="org-switcher-chevron" />
            <span className="visually-hidden">, Organisation wechseln</span>
          </button>
        )}
      />
      {/* Portaled: the app bar title around the switcher does not wrap text. */}
      {creating &&
        createPortal(<NewOrganizationDialog onClose={() => setCreating(false)} />, document.body)}
    </>
  )
}
