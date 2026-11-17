import { useMemo, useState, type FormEvent } from 'react'
import { getOverview } from '../api'
import { roleLabel } from '../format'
import { link, navigate, orgPath } from '../route'
import { useAccount } from '../session'
import { NewOrganizationDialog } from '../shell/NewOrganizationDialog'
import type { OrganizationOverview, OrgStats, UserOrganization } from '../types'
import {
  Avatar,
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  Icon,
  PageHeader,
  Skeleton,
  StatCard,
  TextField,
} from '../ui'
import { LoadError } from './org/LoadError'
import { plural } from './org/text'
import { useLoad } from './org/useLoad'
import './org/org.css'

/** Organizations that need attention first: most overdue, then most soon due. */
function byUrgency(a: OrganizationOverview, b: OrganizationOverview): number {
  return (
    b.stats.overdue - a.stats.overdue ||
    b.stats.due_soon - a.stats.due_soon ||
    a.name.localeCompare(b.name, 'de')
  )
}

/**
 * All organizations of the user with their key numbers, sorted so that those
 * with overdue inspections come first. The start page for users with none or
 * many organizations, e.g. an external inspector who serves several clubs.
 */
export function Organizations() {
  const { me } = useAccount()
  const [creating, setCreating] = useState(false)
  const [onlyOverdue, setOnlyOverdue] = useState(false)
  const { data, failed, retry } = useLoad(getOverview)
  const canCreate = me.can_create_organization

  const sorted = useMemo(() => (data ? [...data].sort(byUrgency) : null), [data])
  const totals = useMemo(() => (data ? sum(data.map((o) => o.stats)) : null), [data])
  const withOverdue = sorted?.filter((o) => o.stats.overdue > 0).length ?? 0
  const shown = sorted && onlyOverdue ? sorted.filter((o) => o.stats.overdue > 0) : sorted

  if (me.organizations.length === 0) {
    return (
      <>
        <PageHeader title="Organisationen" />
        <NoOrganization canCreate={canCreate} onCreate={() => setCreating(true)} />
        {creating && <NewOrganizationDialog onClose={() => setCreating(false)} />}
      </>
    )
  }

  const many = me.organizations.length > 1

  return (
    <>
      <PageHeader
        title="Organisationen"
        subtitle={
          totals && withOverdue > 0
            ? `In ${plural(withOverdue, 'Organisation', 'Organisationen')} ist etwas überfällig.`
            : totals && many
              ? 'Überall ist alles geprüft.'
              : 'Vereine, Hallen und Firmen, in denen du Mitglied bist.'
        }
        actions={
          canCreate && (
            <Button icon="add" onClick={() => setCreating(true)}>
              Neue Organisation
            </Button>
          )
        }
      />

      {failed && (
        <LoadError onRetry={retry}>Die Kennzahlen konnten nicht geladen werden.</LoadError>
      )}

      {many &&
        (totals ? (
          <div className="orgs-totals" aria-label="Summe über alle Organisationen" role="group">
            <StatCard
              label="Überfällig"
              icon="warning"
              value={totals.overdue}
              tone={totals.overdue > 0 ? 'error' : 'success'}
              trend={totals.overdue > 0 ? 'in allen zusammen' : 'Nichts überfällig'}
            />
            <StatCard
              label="Fällig in 30 Tagen"
              icon="event-upcoming"
              value={totals.due_soon}
              tone={totals.due_soon > 0 ? 'warning' : 'neutral'}
            />
            <StatCard label="Aktives Material" icon="inventory" value={totals.active} />
            <StatCard label="Prüfungen (30 Tage)" icon="fact-check" value={totals.checks_30d} />
          </div>
        ) : (
          !failed && (
            <div className="orgs-totals" aria-hidden="true">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} shape="rect" height={108} />
              ))}
            </div>
          )
        ))}

      {many && withOverdue > 0 && withOverdue < me.organizations.length && (
        <div className="orgs-toolbar">
          <h2>{onlyOverdue ? 'Mit Überfälligem' : 'Alle, Dringendes zuerst'}</h2>
          <Chip
            variant="filter"
            label="Nur mit Überfälligem"
            selected={onlyOverdue}
            onClick={() => setOnlyOverdue((v) => !v)}
          />
        </div>
      )}

      <ul className="orgs-grid">
        {shown
          ? shown.map((o) => (
              <OrganizationCard key={o.id} organization={o} stats={o.stats} />
            ))
          : failed
            ? me.organizations.map((o) => <OrganizationCard key={o.id} organization={o} />)
            : me.organizations.map((o) => (
                <li key={o.id} aria-hidden="true">
                  <Skeleton shape="rect" height={204} />
                </li>
              ))}
      </ul>

      {creating && <NewOrganizationDialog onClose={() => setCreating(false)} />}
    </>
  )
}

function sum(all: OrgStats[]): OrgStats {
  const total: OrgStats = { active: 0, inactive: 0, overdue: 0, due_soon: 0, checks_30d: 0, members: 0 }
  for (const s of all) {
    for (const key of Object.keys(total) as (keyof OrgStats)[]) total[key] += s[key]
  }
  return total
}

interface OrganizationCardProps {
  organization: UserOrganization
  /** Missing when the numbers could not be loaded. */
  stats?: OrgStats
}

function OrganizationCard({ organization: o, stats }: OrganizationCardProps) {
  const material = orgPath(o.id, '/material')
  const overdue = stats?.overdue ?? 0

  let status = null
  if (stats) {
    if (stats.overdue > 0) {
      status = (
        <a className="orgs-card-status is-error" href={link(`${material}?ueberfaellig=1`)}>
          <Icon name="warning" filled />
          <span className="grow">
            <strong>{stats.overdue}</strong> überfällig
          </span>
          <Icon name="arrow-forward" size={20} />
        </a>
      )
    } else if (stats.due_soon > 0) {
      status = (
        <a className="orgs-card-status is-warning" href={link(`${material}?faellig=30`)}>
          <Icon name="event-upcoming" />
          <span className="grow">
            <strong>{stats.due_soon}</strong> in 30 Tagen fällig
          </span>
          <Icon name="arrow-forward" size={20} />
        </a>
      )
    } else if (stats.active > 0) {
      status = (
        <span className="orgs-card-status is-success">
          <Icon name="task-alt" />
          <span>Alles geprüft</span>
        </span>
      )
    } else {
      status = (
        <span className="orgs-card-status">
          <Icon name="inventory" />
          <span>Noch kein Material im Einsatz</span>
        </span>
      )
    }
  }

  return (
    <li className={overdue > 0 ? 'orgs-card has-overdue' : 'orgs-card'}>
      <div className="orgs-card-head">
        <Avatar name={o.name} color={o.color} shape="square" size="lg" decorative />
        <div className="orgs-card-title">
          <h3 className="orgs-card-name">
            <a className="orgs-card-link" href={link(orgPath(o.id, '/uebersicht'))}>
              {o.name}
            </a>
          </h3>
          <Badge variant={o.role === 'owner' ? 'primary' : 'neutral'}>{roleLabel[o.role]}</Badge>
        </div>
      </div>
      {status}
      {stats && (
        <dl className="orgs-card-numbers">
          <div>
            <dt>Aktiv</dt>
            <dd>{stats.active}</dd>
          </div>
          <div>
            <dt>Bald fällig</dt>
            <dd>{stats.due_soon}</dd>
          </div>
          <div>
            <dt>Prüfungen 30 T.</dt>
            <dd>{stats.checks_30d}</dd>
          </div>
          <div>
            <dt>Mitglieder</dt>
            <dd>{stats.members}</dd>
          </div>
        </dl>
      )}
    </li>
  )
}

/** The token of a pasted invitation link, or of a bare token. */
function invitationToken(text: string): string | null {
  const trimmed = text.trim()
  const found = /einladung\/([A-Za-z0-9_-]+)/.exec(trimmed)
  if (found) return found[1]
  return /^[A-Za-z0-9_-]{16,}$/.test(trimmed) ? trimmed : null
}

function NoOrganization({ canCreate, onCreate }: { canCreate: boolean; onCreate: () => void }) {
  const [pasted, setPasted] = useState('')
  const [invalid, setInvalid] = useState(false)

  function open(event: FormEvent) {
    event.preventDefault()
    const token = invitationToken(pasted)
    if (!token) {
      setInvalid(true)
      return
    }
    navigate(`/einladung/${token}`)
  }

  return (
    <>
      <EmptyState
        icon="apartment"
        title="Noch keine Organisation"
        action={
          canCreate && (
            <Button icon="add" size="lg" onClick={onCreate}>
              Organisation anlegen
            </Button>
          )
        }
      >
        <p>
          In RackLog gehört Material immer zu einer Organisation, etwa einem Verein, einer Halle oder
          einer Firma.{' '}
          {canCreate
            ? 'Leg eine eigene an oder tritt mit einem Einladungslink einer bestehenden bei.'
            : 'Lass dir von einem Admin einen Einladungslink schicken.'}
        </p>
      </EmptyState>
      <Card title="Einladungslink bekommen?" className="orgs-join">
        <form className="stack" onSubmit={open}>
          <TextField
            label="Einladungslink"
            hint="Füge den Link ein, den du bekommen hast."
            value={pasted}
            onChange={(value) => {
              setPasted(value)
              setInvalid(false)
            }}
            error={invalid ? 'Das sieht nicht wie ein Einladungslink aus.' : undefined}
            icon="link"
            autoComplete="off"
          />
          <div className="actions">
            <Button type="submit" variant="tonal" icon="group-add" disabled={!pasted.trim()}>
              Einladung öffnen
            </Button>
          </div>
        </form>
      </Card>
    </>
  )
}
