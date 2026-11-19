import { useMemo, useState, type FormEvent } from 'react'
import { getOverview } from '../api'
import { roleLabel } from '../format'
import { link, navigate, orgPath } from '../route'
import { useAccount } from '../session'
import { NewOrganizationDialog } from '../shell/NewOrganizationDialog'
import type { OrganizationOverview, OrgStats, UserOrganization } from '../types'
import {
  Avatar,
  Button,
  Card,
  Chip,
  EmptyState,
  Icon,
  PageHeader,
  Skeleton,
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
        actions={
          canCreate && (
            <Button icon="add" size="sm" onClick={() => setCreating(true)} aria-label="Neue Organisation">
              Neu
            </Button>
          )
        }
      />

      {failed && (
        <LoadError onRetry={retry}>Die Kennzahlen konnten nicht geladen werden.</LoadError>
      )}

      {many && (totals || failed) && (
        <div className="orgs-toolbar">
          {totals && <Totals totals={totals} />}
          {withOverdue > 0 && withOverdue < me.organizations.length && (
            <Chip
              variant="filter"
              label="Nur Überfälliges"
              selected={onlyOverdue}
              onClick={() => setOnlyOverdue((v) => !v)}
            />
          )}
        </div>
      )}

      <ul className="orgs-list">
        {shown
          ? shown.map((o) => <OrganizationRow key={o.id} organization={o} stats={o.stats} />)
          : failed
            ? me.organizations.map((o) => <OrganizationRow key={o.id} organization={o} />)
            : me.organizations.map((o) => (
                <li key={o.id} className="orgs-row" aria-hidden="true">
                  <Skeleton shape="rect" height={32} width={32} />
                  <span className="orgs-row-text">
                    <Skeleton lines={2} />
                  </span>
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

/** The sums over all organizations, as one line. */
function Totals({ totals }: { totals: OrgStats }) {
  return (
    <p className="orgs-totals" aria-label="Summe über alle Organisationen">
      {totals.overdue > 0 ? (
        <span className="orgs-num is-error">
          <Icon name="warning" size={16} filled />
          {totals.overdue} überfällig
        </span>
      ) : (
        <span className="orgs-num is-success">
          <Icon name="task-alt" size={16} />
          nichts überfällig
        </span>
      )}
      {totals.due_soon > 0 && (
        <span className="orgs-num is-warning">
          <Icon name="event-upcoming" size={16} />
          {totals.due_soon} bald fällig
        </span>
      )}
      <span className="orgs-num">{totals.active} aktiv</span>
    </p>
  )
}

interface OrganizationRowProps {
  organization: UserOrganization
  /** Missing when the numbers could not be loaded. */
  stats?: OrgStats
}

/**
 * One organization: avatar, name, role and its numbers. The name links to
 * the overview and covers the row; the overdue or due-soon count on the
 * trailing side links to that filtered list.
 */
function OrganizationRow({ organization: o, stats }: OrganizationRowProps) {
  const material = orgPath(o.id, '/material')

  let trailing = null
  if (stats && stats.overdue > 0) {
    trailing = (
      <a
        className="orgs-row-status is-error"
        href={link(`${material}?ueberfaellig=1`)}
        aria-label={`${stats.overdue} überfällig in ${o.name}`}
      >
        <Icon name="warning" size={20} filled />
        <strong>{stats.overdue}</strong>
      </a>
    )
  } else if (stats && stats.due_soon > 0) {
    trailing = (
      <a
        className="orgs-row-status is-warning"
        href={link(`${material}?faellig=30`)}
        aria-label={`${stats.due_soon} in 30 Tagen fällig in ${o.name}`}
      >
        <Icon name="event-upcoming" size={20} />
        <strong>{stats.due_soon}</strong>
      </a>
    )
  } else if (stats && stats.active > 0) {
    trailing = (
      <span className="orgs-row-status is-success" title="Alles geprüft">
        <Icon name="task-alt" size={20} label="Alles geprüft" />
      </span>
    )
  }

  return (
    <li className={stats && stats.overdue > 0 ? 'orgs-row has-overdue' : 'orgs-row'}>
      <Avatar name={o.name} color={o.color} shape="square" size="sm" decorative />
      <span className="orgs-row-text">
        <a className="orgs-row-link" href={link(orgPath(o.id, '/uebersicht'))}>
          {o.name}
        </a>
        <span className="orgs-row-sub">
          {roleLabel[o.role]}
          {stats &&
            (stats.active + stats.inactive === 0
              ? ' · noch kein Material'
              : ` · ${stats.active} aktiv · ${stats.due_soon} bald fällig · ${stats.checks_30d} geprüft (30 T.) · ${plural(stats.members, 'Mitglied', 'Mitglieder')}`)}
        </span>
      </span>
      {trailing}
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
            <Button icon="add" onClick={onCreate}>
              Organisation anlegen
            </Button>
          )
        }
      />
      <Card title="Einladungslink" className="orgs-join">
        <form className="orgs-join-form" onSubmit={open}>
          <TextField
            label="Einladungslink"
            hideLabel
            placeholder="Link einfügen"
            value={pasted}
            onChange={(value) => {
              setPasted(value)
              setInvalid(false)
            }}
            error={invalid ? 'Das sieht nicht wie ein Einladungslink aus.' : undefined}
            icon="link"
            autoComplete="off"
          />
          <Button type="submit" variant="tonal" disabled={!pasted.trim()}>
            Öffnen
          </Button>
        </form>
      </Card>
    </>
  )
}
