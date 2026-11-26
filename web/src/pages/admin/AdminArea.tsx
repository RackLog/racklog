import { link } from '../../route'
import { useAccount } from '../../session'
import { NotFound } from '../../shell/StatusPages'
import { EmptyState, PageHeader, Tabs } from '../../ui'
import { AdminEvents } from './AdminEvents'
import { AdminInvitations } from './AdminInvitations'
import { AdminOrganizations } from './AdminOrganizations'
import { AdminOverview } from './AdminOverview'
import { AdminSettings } from './AdminSettings'
import { AdminUsers } from './AdminUsers'
import './admin.css'

interface AdminPage {
  path: string
  label: string
  /** Only for admin_level 'full'. */
  full?: boolean
}

const PAGES: AdminPage[] = [
  { path: '/admin', label: 'Übersicht' },
  { path: '/admin/nutzer', label: 'Nutzer' },
  { path: '/admin/einladungen', label: 'Einladungen' },
  { path: '/admin/organisationen', label: 'Organisationen' },
  { path: '/admin/protokoll', label: 'Protokoll' },
  { path: '/admin/einstellungen', label: 'Einstellungen', full: true },
]

/** The instance admin area at #/admin and below. */
export function AdminArea({ path }: { path: string }) {
  const { me } = useAccount()
  const level = me.admin_level
  if (level === '') {
    return (
      <EmptyState icon="lock" title="Kein Zugriff auf die Instanzverwaltung">
        Die Instanzverwaltung ist Administratorinnen und Administratoren dieser RackLog-Instanz vorbehalten.
      </EmptyState>
    )
  }
  const full = level === 'full'
  const pages = PAGES.filter((p) => full || !p.full)
  const current = pages.find((p) => p.path === path)
  if (!current) return <NotFound />

  return (
    <div className="admin">
      <PageHeader
        title="Instanzverwaltung"
        subtitle={full ? 'Volle Verwaltung' : 'Nutzerverwaltung'}
      />
      <Tabs
        label="Bereiche der Instanzverwaltung"
        items={pages.map((p) => ({ label: p.label, href: link(p.path), current: p === current }))}
      />
      <div className="admin-page">
        {path === '/admin' && <AdminOverview />}
        {path === '/admin/nutzer' && <AdminUsers full={full} />}
        {path === '/admin/einladungen' && <AdminInvitations />}
        {path === '/admin/organisationen' && <AdminOrganizations full={full} />}
        {path === '/admin/protokoll' && <AdminEvents />}
        {path === '/admin/einstellungen' && <AdminSettings />}
      </div>
    </div>
  )
}
