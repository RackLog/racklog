import { getOrganization, listMaterialTypes } from '../../api'
import { checkResultLabel, roleDescription, roleLabel } from '../../format'
import { link } from '../../route'
import { useSession } from '../../session'
import type { OrganizationDetail, RecentCheck } from '../../types'
import {
  Avatar,
  Badge,
  Button,
  Card,
  Icon,
  List,
  ListItem,
  PageHeader,
  Skeleton,
  StatCard,
  type IconName,
} from '../../ui'
import { LoadError } from './LoadError'
import { formatDay, plural } from './text'
import { useLoad } from './useLoad'
import './org.css'

interface OverviewData {
  detail: OrganizationDetail
  /** Number of material types; only loaded while there is no gear yet. */
  typeCount: number | null
}

async function loadOverview(): Promise<OverviewData> {
  const detail = await getOrganization()
  const empty = detail.stats.active + detail.stats.inactive === 0
  const typeCount = empty ? (await listMaterialTypes()).length : null
  return { detail, typeCount }
}

/**
 * The start page of an organization: what needs doing (overdue and soon due
 * inspections), the key numbers, the newest inspections and shortcuts. An
 * organization without gear gets a guide to its first steps instead.
 */
export function Overview() {
  const { organization, path } = useSession()
  const { data, failed, retry } = useLoad(loadOverview)

  return (
    <>
      <PageHeader
        title={organization.name}
        subtitle={
          <span className="ov-role">
            <Badge variant={organization.role === 'owner' ? 'primary' : 'neutral'}>
              {roleLabel[organization.role]}
            </Badge>
            <span>{roleDescription[organization.role]}</span>
          </span>
        }
      />

      {failed && (
        <LoadError onRetry={retry}>Die Übersicht konnte nicht geladen werden.</LoadError>
      )}

      {data === undefined ? (
        !failed && <OverviewSkeleton />
      ) : data.typeCount !== null ? (
        <FirstSteps detail={data.detail} typeCount={data.typeCount} />
      ) : (
        <>
          <Status detail={data.detail} />
          <Numbers detail={data.detail} />
          <div className="ov-columns">
            <RecentChecks checks={data.detail.recent_checks ?? []} />
            <QuickActions />
          </div>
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
      <Skeleton shape="rect" height={112} />
      <div className="stat-grid">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} shape="rect" height={108} />
        ))}
      </div>
      <Skeleton shape="rect" height={240} />
    </div>
  )
}

/** The one sentence that says whether something needs doing. */
function Status({ detail }: { detail: OrganizationDetail }) {
  const { path } = useSession()
  const { overdue, due_soon: dueSoon, active } = detail.stats

  if (overdue > 0) {
    return (
      <section className="ov-status ov-status-error" aria-labelledby="ov-status-title">
        <span className="ov-status-icon" aria-hidden="true">
          <Icon name="warning" size={28} filled />
        </span>
        <div className="ov-status-text">
          <h2 id="ov-status-title">
            {plural(overdue, 'Prüfung', 'Prüfungen')} überfällig
          </h2>
          <p>
            Prüfe dieses Material so bald wie möglich oder sondere es aus.
            {dueSoon > 0 && ` Außerdem ${dueSoon === 1 ? 'wird' : 'werden'} ${dueSoon} in den nächsten 30 Tagen fällig.`}
          </p>
        </div>
        <Button
          variant="error"
          trailingIcon="arrow-forward"
          href={link(`${path('/material')}?ueberfaellig=1`)}
        >
          Überfälliges ansehen
        </Button>
      </section>
    )
  }

  if (active === 0) {
    return (
      <section className="ov-status" aria-labelledby="ov-status-title">
        <span className="ov-status-icon" aria-hidden="true">
          <Icon name="inventory" size={28} />
        </span>
        <div className="ov-status-text">
          <h2 id="ov-status-title">Kein Material im Einsatz</h2>
          <p>Alles Material dieser Organisation ist ausgesondert oder deaktiviert.</p>
        </div>
      </section>
    )
  }

  return (
    <section className="ov-status ov-status-success" aria-labelledby="ov-status-title">
      <span className="ov-status-icon" aria-hidden="true">
        <Icon name="task-alt" size={28} />
      </span>
      <div className="ov-status-text">
        <h2 id="ov-status-title">Alle Prüfungen sind aktuell</h2>
        <p>
          {dueSoon > 0
            ? `${plural(dueSoon, 'Prüfung wird', 'Prüfungen werden')} in den nächsten 30 Tagen fällig.`
            : 'In den nächsten 30 Tagen wird nichts fällig.'}
        </p>
      </div>
      {dueSoon > 0 && (
        <Button
          variant="tonal"
          trailingIcon="arrow-forward"
          href={link(`${path('/material')}?faellig=30`)}
        >
          Bald fällige ansehen
        </Button>
      )}
    </section>
  )
}

function Numbers({ detail }: { detail: OrganizationDetail }) {
  const { path } = useSession()
  const s = detail.stats
  return (
    <div className="stat-grid ov-stats">
      <StatCard
        label="Aktives Material"
        icon="inventory"
        value={s.active}
        tone="primary"
        href={link(path('/material'))}
        trend={s.inactive > 0 ? `${s.inactive} außer Betrieb` : undefined}
      />
      <StatCard
        label="Überfällig"
        icon="warning"
        value={s.overdue}
        tone={s.overdue > 0 ? 'error' : 'neutral'}
        href={link(`${path('/material')}?ueberfaellig=1`)}
        trend={s.overdue === 0 ? 'Nichts überfällig' : 'Jetzt prüfen'}
      />
      <StatCard
        label="Fällig in 30 Tagen"
        icon="event-upcoming"
        value={s.due_soon}
        tone={s.due_soon > 0 ? 'warning' : 'neutral'}
        href={link(`${path('/material')}?faellig=30`)}
      />
      <StatCard
        label="Prüfungen (30 Tage)"
        icon="fact-check"
        value={s.checks_30d}
        href={link(path('/auswertung'))}
      />
      <StatCard label="Mitglieder" icon="group" value={s.members} href={link(path('/team'))} />
    </div>
  )
}

const resultIcon: Record<RecentCheck['result'], IconName> = {
  Passed: 'check-circle',
  Discarded: 'cancel',
}

function RecentChecks({ checks }: { checks: RecentCheck[] }) {
  const { path } = useSession()
  return (
    <Card
      title="Letzte Prüfungen"
      actions={
        checks.length > 0 && (
          <Button variant="text" size="sm" href={link(path('/auswertung'))}>
            Auswertung
          </Button>
        )
      }
    >
      {checks.length === 0 ? (
        <p className="muted">Hier erscheinen die Prüfungen, sobald jemand eine erfasst.</p>
      ) : (
        <List>
          {checks.map((check) => (
            <ListItem
              key={check.id}
              href={link(path(`/material/${check.material_id}`))}
              leading={
                <span className={`ov-result ov-result-${check.result.toLowerCase()}`}>
                  <Icon name={resultIcon[check.result]} label={checkResultLabel[check.result]} />
                </span>
              }
              title={check.material_name}
              detail={
                <span className="ov-check-detail">
                  <Badge variant={check.result === 'Passed' ? 'success' : 'danger'}>
                    {checkResultLabel[check.result]}
                  </Badge>
                  <span>
                    {formatDay(check.date)}
                    {check.checked_by_name && ` · ${check.checked_by_name}`}
                  </span>
                </span>
              }
            />
          ))}
        </List>
      )}
    </Card>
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
    can('inspector') && {
      label: 'Material erfassen',
      icon: 'add',
      href: link(`${path('/material')}?neu=`),
    },
    { label: 'Material', icon: 'inventory', href: link(path('/material')) },
    { label: 'Bericht (PDF)', icon: 'description', href: link(path('/auswertung')) },
    can('inspector') && { label: 'CSV-Import', icon: 'upload-file', href: link(path('/import')) },
    { label: 'Materialtypen', icon: 'category', href: link(path('/typen')) },
    can('admin')
      ? { label: 'Mitglied einladen', icon: 'person-add', href: link(`${path('/team')}?einladen=1`) }
      : { label: 'Team', icon: 'group', href: link(path('/team')) },
    can('admin') && { label: 'Einstellungen', icon: 'settings', href: link(path('/einstellungen')) },
  ]

  return (
    <Card title="Schnellzugriff">
      <nav className="ov-shortcuts" aria-label="Schnellzugriff">
        {items
          .filter((item): item is Shortcut => item !== false)
          .map((item) => (
            <a key={item.label} className="shortcut" href={item.href}>
              <span className="shortcut-icon">
                <Icon name={item.icon} />
              </span>
              <span>{item.label}</span>
            </a>
          ))}
      </nav>
    </Card>
  )
}

interface Step {
  title: string
  text: string
  done: boolean
  action?: { label: string; href: string; icon: IconName }
}

/** Guides a new organization from nothing to its first inspected gear. */
function FirstSteps({ detail, typeCount }: { detail: OrganizationDetail; typeCount: number }) {
  const { organization, can, path } = useSession()
  const hasTypes = typeCount > 0

  const steps: Step[] = [
    {
      title: 'Materialtyp anlegen',
      text: hasTypes
        ? `${plural(typeCount, 'Materialtyp ist', 'Materialtypen sind')} angelegt.`
        : can('admin')
          ? 'Ein Typ legt fest, wie oft Material geprüft werden muss, zum Beispiel „Klettergurt, jährlich“. Der Katalog hilft dabei.'
          : 'Ein Admin legt fest, welche Arten von Material es gibt und wie oft sie geprüft werden.',
      done: hasTypes,
      action:
        !hasTypes && can('admin')
          ? { label: 'Materialtyp anlegen', href: link(path('/typen')), icon: 'category' }
          : undefined,
    },
    {
      title: 'Material erfassen',
      text: can('inspector')
        ? 'Scanne den Code oder NFC-Tag am Material oder importiere eine Liste als CSV.'
        : 'Prüfer erfassen das Material, meist direkt mit dem Code oder NFC-Tag daran.',
      done: false,
      action:
        hasTypes && can('inspector')
          ? { label: 'Material erfassen', href: link(`${path('/material')}?neu=`), icon: 'add' }
          : undefined,
    },
    {
      title: 'Leute einladen',
      text:
        detail.stats.members > 1
          ? `Ihr seid ${detail.stats.members} im Team.`
          : can('admin')
            ? 'Lade Prüfer und Leser per Link ein. Jede Rolle sieht nur, was sie braucht.'
            : 'Admins laden weitere Leute per Link ein.',
      done: detail.stats.members > 1,
      action:
        detail.stats.members <= 1 && can('admin')
          ? { label: 'Einladen', href: link(`${path('/team')}?einladen=1`), icon: 'person-add' }
          : undefined,
    },
  ]
  const next = steps.findIndex((s) => !s.done)

  return (
    <section className="ov-welcome" aria-labelledby="ov-welcome-title">
      <div className="ov-welcome-head">
        <Avatar name={organization.name} color={organization.color} shape="square" size="lg" decorative />
        <div>
          <h2 id="ov-welcome-title" className="ov-welcome-title">
            Willkommen in „{organization.name}“
          </h2>
          <p className="muted">
            {can('inspector')
              ? 'Noch gibt es hier kein Material. In drei Schritten kann es losgehen.'
              : 'Noch gibt es hier kein Material. Sobald es erfasst ist, siehst du hier, was zu prüfen ist.'}
          </p>
        </div>
      </div>
      <ol className="ov-steps">
        {steps.map((step, index) => (
          <li
            key={step.title}
            className={[
              'ov-step',
              step.done ? 'is-done' : '',
              index === next ? 'is-next' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <span className="ov-step-marker" aria-hidden="true">
              {step.done ? <Icon name="check" size={20} /> : index + 1}
            </span>
            <div className="ov-step-body">
              <h3 className="ov-step-title">
                {step.title}
                {step.done && <span className="visually-hidden"> (erledigt)</span>}
              </h3>
              <p className="muted">{step.text}</p>
              {step.action && (
                <div className="actions">
                  <Button
                    href={step.action.href}
                    icon={step.action.icon}
                    variant={index === next ? 'filled' : 'tonal'}
                  >
                    {step.action.label}
                  </Button>
                  {index === 1 && can('inspector') && (
                    <Button variant="text" href={link(path('/import'))} icon="upload-file">
                      CSV importieren
                    </Button>
                  )}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
