import type { ReactNode } from 'react'
import { getOverview } from '../../adminApi'
import { formatDate } from '../../format'
import { link } from '../../route'
import { Card, List, ListItem, Skeleton, StatCard } from '../../ui'
import { LoadError } from '../org/LoadError'
import { useLoad } from '../org/useLoad'

const bytes = (n: number): string =>
  n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} kB`

/** Key numbers of the whole instance and what needs attention. */
export function AdminOverview() {
  const { data, failed, retry } = useLoad(getOverview)
  if (failed) return <LoadError onRetry={retry}>Die Übersicht konnte nicht geladen werden.</LoadError>
  if (!data) return <Skeleton lines={6} />

  const { totals, last_30_days: recent } = data
  const max = Math.max(1, ...data.checks_per_week.map((w) => w.count))
  const plus = (n: number) => (n > 0 ? `+${n} in 30 Tagen` : undefined)

  return (
    <>
      <div className="admin-stats">
        <StatCard label="Nutzer" icon="person" value={totals.users} trend={plus(recent.users)} href={link('/admin/nutzer')} />
        <StatCard
          label="Organisationen"
          icon="apartment"
          value={totals.organizations}
          trend={plus(recent.organizations)}
          href={link('/admin/organisationen')}
        />
        <StatCard label="Material" icon="inventory" value={totals.gear} trend={plus(recent.gear)} />
        <StatCard label="Prüfungen" icon="fact-check" value={totals.checks} trend={plus(recent.checks)} />
        <StatCard
          label="Offene Einladungen"
          icon="mail"
          value={data.open_invitations}
          href={link('/admin/einladungen')}
        />
      </div>

      {data.checks_per_week.length > 0 && (
        <Card title="Prüfungen pro Woche">
          <div className="admin-bars" role="img" aria-label="Prüfungen pro Woche">
            {data.checks_per_week.map((w) => (
              <span
                key={w.week}
                className="admin-bar"
                style={{ height: `${(w.count / max) * 100}%` }}
                title={`Woche ab ${formatDate(w.week)}: ${w.count}`}
              />
            ))}
          </div>
        </Card>
      )}

      <div className="admin-columns">
        <Section title="Aktivste Organisationen (30 Tage)" empty="Keine Prüfungen in den letzten 30 Tagen">
          {data.most_active.map((o) => (
            <ListItem key={o.id} title={o.name} detail={`${o.checks_30d ?? 0} Prüfungen`} />
          ))}
        </Section>
        <Section title="Ohne Inhaber" empty="Jede Organisation hat einen Inhaber">
          {data.without_owner.map((o) => (
            <ListItem key={o.id} title={o.name} href={link('/admin/organisationen')} />
          ))}
        </Section>
        <Section title="Inaktive Organisationen" empty="Keine">
          {data.inactive.map((o) => (
            <ListItem
              key={o.id}
              title={o.name}
              detail={o.last_check_at ? `Letzte Prüfung ${formatDate(o.last_check_at)}` : 'Noch keine Prüfung'}
            />
          ))}
        </Section>
        <Section title="Nutzer ohne Organisation" empty="Keine">
          {data.users_without_organization.map((u) => (
            <ListItem key={u.id} title={u.name} detail={u.email} />
          ))}
        </Section>
      </div>

      <Card title="System">
        <p className="admin-muted">
          Version {data.system.version || 'unbekannt'} · Datenbank {bytes(data.system.database_bytes)} · Letzte
          Sicherung {data.system.last_backup_at ? formatDate(data.system.last_backup_at) : 'unbekannt'}
        </p>
      </Card>
    </>
  )
}

function Section({ title, empty, children }: { title: string; empty: string; children: ReactNode[] }) {
  return (
    <section>
      <h2 className="admin-head">{title}</h2>
      {children.length === 0 ? <p className="admin-none">{empty}</p> : <List>{children}</List>}
    </section>
  )
}
