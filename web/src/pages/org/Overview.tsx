import { getOrganization, listCollections, listMaterialTypes } from '../../api'
import { checkLabel } from '../../format'
import { link } from '../../route'
import { useSession } from '../../session'
import type { OrganizationDetail, RecentCheck } from '../../types'
import { Button, Card, Icon, Skeleton, StatCard, type IconName } from '../../ui'
import { collectionsSkipped } from '../start/progress'
import { LoadError } from './LoadError'
import { formatDay, plural } from './text'
import { useLoad } from './useLoad'
import './org.css'

interface OverviewData {
  detail: OrganizationDetail
  /** Number of material types; only loaded while there is no gear yet. */
  typeCount: number | null
  /** Number of collections, loaded with typeCount; null if unavailable. */
  collectionCount: number | null
}

async function loadOverview(): Promise<OverviewData> {
  const detail = await getOrganization()
  const empty = detail.stats.active + detail.stats.inactive === 0
  if (!empty) return { detail, typeCount: null, collectionCount: null }
  const [types, collections] = await Promise.all([
    listMaterialTypes(),
    listCollections().catch(() => null),
  ])
  return { detail, typeCount: types.length, collectionCount: collections?.length ?? null }
}

/**
 * The start page of an organization: the key numbers (each a link to its
 * filtered list), shortcuts, and the newest inspections. The top bar already
 * names the organization and the role, so there is no title block. An
 * organization without gear gets its first steps instead.
 */
export function Overview() {
  const { path } = useSession()
  const { data, failed, retry } = useLoad(loadOverview)

  return (
    <>
      <h1 className="visually-hidden">Übersicht</h1>

      {failed && (
        <LoadError onRetry={retry}>Die Übersicht konnte nicht geladen werden.</LoadError>
      )}

      {data === undefined ? (
        !failed && <OverviewSkeleton />
      ) : data.typeCount !== null ? (
        <FirstSteps detail={data.detail} typeCount={data.typeCount} collectionCount={data.collectionCount} />
      ) : (
        <>
          <Numbers detail={data.detail} />
          <QuickActions />
          <RecentChecks checks={data.detail.recent_checks ?? []} />
        </>
      )}

      {data === undefined && failed && (
        <Button variant="tonal" href={link(path('/material'))} icon="inventory">
          Zum Material
        </Button>
      )}
    </>
  )
}

function OverviewSkeleton() {
  return (
    <div className="stack" aria-busy="true" aria-label="Übersicht wird geladen">
      <div className="ov-stats">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} shape="rect" height={56} />
        ))}
      </div>
      <Skeleton shape="rect" height={88} />
      <Skeleton shape="rect" height={320} />
    </div>
  )
}

/** Five small tiles; overdue and due soon keep their color and icon. */
function Numbers({ detail }: { detail: OrganizationDetail }) {
  const { path } = useSession()
  const s = detail.stats
  return (
    <div className="ov-stats" role="group" aria-label="Kennzahlen">
      <StatCard label="Aktiv" value={s.active} tone="primary" href={link(path('/material'))} />
      <StatCard
        label="Überfällig"
        icon={s.overdue > 0 ? 'warning' : undefined}
        value={s.overdue}
        tone={s.overdue > 0 ? 'error' : 'neutral'}
        href={link(`${path('/material')}?ueberfaellig=1`)}
      />
      <StatCard
        label="Bald fällig"
        icon={s.due_soon > 0 ? 'event-upcoming' : undefined}
        value={s.due_soon}
        tone={s.due_soon > 0 ? 'warning' : 'neutral'}
        href={link(`${path('/material')}?faellig=30`)}
      />
      <StatCard label="Prüfungen 30 T." value={s.checks_30d} href={link(path('/auswertung'))} />
      <StatCard label="Mitglieder" value={s.members} href={link(path('/team'))} />
    </div>
  )
}

interface Shortcut {
  label: string
  icon: IconName
  href: string
}

function QuickActions() {
  const { can, path } = useSession()
  const items: (Shortcut | false)[] = [
    can('inspector') && { label: 'Multimodus', icon: 'bolt', href: link(path('/multi')) },
    can('inspector') && {
      label: 'Neues Material',
      icon: 'add',
      href: link(`${path('/material')}?neu=`),
    },
    { label: 'Material', icon: 'inventory', href: link(path('/material')) },
    { label: 'Auswertung', icon: 'description', href: link(path('/auswertung')) },
    can('inspector') && { label: 'Importieren', icon: 'upload-file', href: link(path('/import')) },
    { label: 'Materialtypen', icon: 'category', href: link(path('/typen')) },
    can('admin')
      ? { label: 'Einladen', icon: 'person-add', href: link(`${path('/team')}?einladen=1`) }
      : { label: 'Team', icon: 'group', href: link(path('/team')) },
    can('admin') && { label: 'Einstellungen', icon: 'settings', href: link(path('/einstellungen')) },
  ]

  return (
    <nav className="ov-shortcuts" aria-label="Schnellzugriff">
      {items
        .filter((item): item is Shortcut => item !== false)
        .map((item) => (
          <a key={item.label} className="ov-shortcut" href={item.href}>
            <Icon name={item.icon} size={20} />
            <span>{item.label}</span>
          </a>
        ))}
    </nav>
  )
}

const resultIcon: Record<RecentCheck['result'], IconName> = {
  Passed: 'check-circle',
  Discarded: 'cancel',
}

/** The newest inspections, in the row shape of the Multimodus log. */
function RecentChecks({ checks }: { checks: RecentCheck[] }) {
  const { path } = useSession()
  return (
    <Card
      title="Letzte Prüfungen"
      actions={
        checks.length > 0 && (
          <Button variant="text" size="sm" href={link(path('/auswertung'))}>
            Alle
          </Button>
        )
      }
    >
      {checks.length === 0 ? (
        <p className="ov-empty">Noch keine Prüfungen</p>
      ) : (
        <ol className="ov-log">
          {checks.map((check) => (
            <li key={check.id} className={`ov-entry is-${check.result.toLowerCase()}`}>
              <Icon name={check.repair ? 'build' : resultIcon[check.result]} size={20} filled className="ov-entry-icon" />
              <a className="ov-entry-name" href={link(path(`/material/${check.material_id}`))}>
                {check.material_name}
              </a>
              <span className="ov-entry-sub">
                {formatDay(check.date)} ·{' '}
                <span className="ov-entry-outcome">{checkLabel(check)}</span>
                {check.checked_by_name && ` · ${check.checked_by_name}`}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  )
}

interface Step {
  title: string
  /** A short count once the step is done, e.g. "3 angelegt". */
  done: string | null
  action?: { label: string; href: string; icon: IconName }
  /** A second, quieter way to do the step. */
  alternative?: { label: string; href: string; icon: IconName }
}

interface FirstStepsProps {
  detail: OrganizationDetail
  typeCount: number
  collectionCount: number | null
}

/**
 * The first steps of a new organization as a checklist, one line each with
 * its button, and "Weiter einrichten" into the guided setup at the open step.
 */
function FirstSteps({ detail, typeCount, collectionCount }: FirstStepsProps) {
  const { can, path, organization } = useSession()
  const hasTypes = typeCount > 0
  const members = detail.stats.members
  const skipped = collectionsSkipped(organization.id)

  const steps: Step[] = [
    ...(collectionCount === null
      ? []
      : [
          {
            title: 'Sammlungen anlegen',
            done:
              collectionCount > 0
                ? plural(collectionCount, 'Sammlung', 'Sammlungen')
                : skipped
                  ? 'übersprungen'
                  : null,
            action:
              collectionCount === 0 && !skipped && can('admin')
                ? { label: 'Sammlungen anlegen', href: link(path('/sammlungen')), icon: 'library-add' as IconName }
                : undefined,
          },
        ]),
    {
      title: 'Materialtyp anlegen',
      done: hasTypes ? plural(typeCount, 'Typ', 'Typen') : null,
      action:
        !hasTypes && can('admin')
          ? { label: 'Materialtyp anlegen', href: link(path('/typen')), icon: 'category' }
          : undefined,
      // A Scannable export brings its own types; importing it is for admins.
      alternative:
        !hasTypes && can('admin')
          ? { label: 'Aus Scannable importieren', href: link(path('/import')), icon: 'upload-file' }
          : undefined,
    },
    {
      title: 'Material erfassen',
      done: null,
      action:
        hasTypes && can('inspector')
          ? { label: 'Material erfassen', href: link(`${path('/material')}?neu=`), icon: 'add' }
          : undefined,
      alternative:
        hasTypes && can('inspector')
          ? { label: 'Importieren', href: link(path('/import')), icon: 'upload-file' }
          : undefined,
    },
    {
      title: 'Leute einladen',
      done: members > 1 ? plural(members, 'Mitglied', 'Mitglieder') : null,
      action:
        members <= 1 && can('admin')
          ? { label: 'Leute einladen', href: link(`${path('/team')}?einladen=1`), icon: 'person-add' }
          : undefined,
    },
  ]
  const next = steps.findIndex((s) => s.done === null)

  return (
    <Card
      title="Erste Schritte"
      actions={
        can('inspector') && (
          <Button size="sm" variant="text" href={link(path('/start'))} trailingIcon="arrow-forward">
            Weiter einrichten
          </Button>
        )
      }
    >
      <ol className="ov-steps">
        {steps.map((step, index) => (
          <li
            key={step.title}
            className={['ov-step', step.done !== null ? 'is-done' : '', index === next ? 'is-next' : '']
              .filter(Boolean)
              .join(' ')}
          >
            <span className="ov-step-marker" aria-hidden="true">
              {step.done !== null ? <Icon name="check" size={18} /> : index + 1}
            </span>
            {step.action ? (
              <span className="ov-step-actions">
                <Button
                  size="sm"
                  href={step.action.href}
                  icon={step.action.icon}
                  variant={index === next ? 'filled' : 'tonal'}
                >
                  {step.action.label}
                </Button>
                {step.alternative && (
                  <Button size="sm" variant="text" href={step.alternative.href} icon={step.alternative.icon}>
                    {step.alternative.label}
                  </Button>
                )}
              </span>
            ) : (
              <span className="ov-step-title">
                {step.title}
                {step.done !== null && (
                  <>
                    <span className="visually-hidden"> (erledigt)</span>
                    <span className="ov-step-done"> · {step.done}</span>
                  </>
                )}
              </span>
            )}
          </li>
        ))}
      </ol>
    </Card>
  )
}
