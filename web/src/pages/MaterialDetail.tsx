import { useEffect, useState, type ReactNode } from 'react'
import { ApiError, deleteMaterial, getMaterial, removeMaterialFromGroup, setMaterialActive } from '../api'
import { checkResultLabel, formatDate, formatMonth, materialName } from '../format'
import { useMaterialTypes } from '../hooks'
import { onSynced } from '../offline/sync'
import { link, navigate } from '../route'
import { useSession } from '../session'
import { ScanAction } from '../shell/ScanAction'
import type { Check, LinkedMaterial, MaterialDetail as Material, MaterialType } from '../types'
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Icon,
  IconButton,
  Menu,
  PageHeader,
  Skeleton,
  useSnackbar,
  type MenuEntry,
  Notice,
} from '../ui'
import { LoadFailed, StatePill, StateTile } from './gear/bits'
import { CheckSheet } from './gear/CheckSheet'
import { CheckTimeline, ProductCard } from './gear/DetailParts'
import { GearList } from './gear/GearList'
import { invalidateGearList } from './gear/listStore'
import {
  daysFromToday,
  gearStatus,
  lifespanEnd,
  relativeDays,
  stateLook,
  type GearStatus,
} from './gear/status'
import { hasProductData, SPLIT_QUERY, useMedia } from './gear/util'
import { LinkMaterial } from './LinkMaterial'
import { MaterialForm } from './MaterialForm'

type Dialog = 'check' | 'edit' | 'link' | 'deactivate' | 'delete' | null

/**
 * One piece of gear, usually opened by scanning its tag. The top answers
 * "may I use this, and when is it due?"; below follow product data, the
 * inspection history and linked gear. From 1200 px the gear list stays
 * beside it.
 */
export function MaterialDetail({ id }: { id: number }) {
  const split = useMedia(SPLIT_QUERY)
  if (!split) return <GearDetail id={id} split={false} />
  return (
    <div className="gear-split">
      <GearList split selectedId={id} />
      <div className="gear-split-detail">
        <GearDetail id={id} split />
      </div>
    </div>
  )
}

const newestFirst = (checks: Check[]): Check[] =>
  [...checks].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)

function GearDetail({ id, split }: { id: number; split: boolean }) {
  const { can, path } = useSession()
  const canEdit = can('inspector')
  const types = useMaterialTypes()
  const snackbar = useSnackbar()
  const [material, setMaterial] = useState<Material | null>(null)
  const [loadError, setLoadError] = useState<'missing' | 'failed' | null>(null)
  const [version, setVersion] = useState(0)

  const [dialog, setDialog] = useState<Dialog>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    // Opened from further down a list (or by a scan), start at the top.
    window.scrollTo(0, 0)
  }, [])

  useEffect(() => {
    let cancelled = false
    getMaterial(id)
      .then((m) => {
        if (cancelled) return
        setMaterial(m)
        setLoadError(null)
      })
      .catch((err) => {
        if (cancelled) return
        setLoadError(err instanceof ApiError && err.status === 404 ? 'missing' : 'failed')
      })
    return () => {
      cancelled = true
    }
  }, [id, version])

  const reload = () => setVersion((v) => v + 1)

  // Inspections recorded offline have reached the server: show its version.
  useEffect(() => onSynced(() => setVersion((v) => v + 1)), [])

  function open(next: Dialog) {
    setActionError(null)
    setDialog(next)
  }

  /** Runs an action from a confirm dialog and keeps the dialog open on failure. */
  async function run(action: () => Promise<void>, failure: string) {
    setBusy(true)
    setActionError(null)
    try {
      await action()
      setDialog(null)
    } catch {
      setActionError(failure)
    } finally {
      setBusy(false)
    }
  }

  const listHref = link(path('/material'))
  const back = split ? undefined : { href: listHref, label: 'Material' }

  if (loadError && !material) {
    return (
      <div className="gear-detail">
        <PageHeader title="Material" back={back} />
        {loadError === 'missing' ? (
          <EmptyState
            icon="search"
            title="Nicht gefunden"
            action={
              <Button variant="tonal" href={listHref}>
                Zur Materialliste
              </Button>
            }
          >
            <p>Dieses Material gibt es in dieser Organisation nicht, oder es wurde gelöscht.</p>
          </EmptyState>
        ) : (
          <LoadFailed onRetry={reload}>Das Material konnte nicht geladen werden.</LoadFailed>
        )}
      </div>
    )
  }

  if (!material) return <DetailSkeleton back={back} />

  const name = materialName(material)
  const type = types?.find((t) => t.id === material.material_type_id)
  const checks = newestFirst(material.checks ?? [])
  const latest = checks[0] as Check | undefined
  const status = gearStatus(material, type, latest?.result)
  const linked = material.linked_materials ?? []
  const grouped = material.group_id !== undefined

  const setActive = (active: boolean) =>
    run(async () => {
      setMaterial(await setMaterialActive(id, active))
      invalidateGearList()
      snackbar.show(active ? `„${name}“ ist wieder aktiv.` : `„${name}“ deaktiviert.`)
    }, 'Der Status konnte nicht geändert werden.')

  const remove = () =>
    run(async () => {
      await deleteMaterial(id)
      invalidateGearList()
      snackbar.show(`„${name}“ gelöscht.`)
      navigate(path('/material'))
    }, 'Das Material konnte nicht gelöscht werden.')

  /** Takes a piece of gear out of the group. Groups below two members dissolve. */
  async function unlink(other: LinkedMaterial) {
    setBusy(true)
    try {
      await removeMaterialFromGroup(other.id, other.group_id)
      snackbar.show(`Verknüpfung mit „${materialName(other)}“ gelöst.`)
      reload()
      invalidateGearList()
    } catch {
      snackbar.show('Die Verknüpfung konnte nicht gelöst werden.')
    } finally {
      setBusy(false)
    }
  }

  const menuItems: MenuEntry[] = [
    ...(material.active
      ? [{ key: 'link', label: 'Mit Material verknüpfen', icon: 'add-link' as const, onSelect: () => open('link') }]
      : []),
    material.active
      ? { key: 'deactivate', label: 'Deaktivieren', icon: 'block', onSelect: () => open('deactivate') }
      : {
          key: 'activate',
          label: 'Wieder aktivieren',
          icon: 'restart-alt',
          onSelect: () => void setActive(true),
        },
    'divider',
    { key: 'delete', label: 'Löschen', icon: 'delete', danger: true, onSelect: () => open('delete') },
  ]

  const canCheck = canEdit && material.active

  return (
    <div className="gear-detail">
      <PageHeader
        title={name}
        back={back}
        subtitle={
          <span className="gear-detail-sub">
            <span>{material.material_type_name}</span>
            {material.tag_id && (
              <span className="gear-mono gear-tag">
                <Icon name="sell" size={16} />
                {material.tag_id}
              </span>
            )}
          </span>
        }
        actions={
          canEdit && (
            <>
              <Button variant="tonal" icon="edit" onClick={() => open('edit')}>
                Bearbeiten
              </Button>
              <Menu
                label="Weitere Aktionen"
                align="end"
                items={menuItems}
                trigger={(props) => (
                  <IconButton icon="more-vert" label="Weitere Aktionen" variant="tonal" {...props} />
                )}
              />
            </>
          )
        }
      />

      <StatusHero
        status={status}
        type={type}
        latest={latest}
        productionDate={material.production_date}
        active={material.active}
        action={
          canCheck ? (
            <Button size="lg" icon="fact-check" onClick={() => open('check')}>
              Prüfung erfassen
            </Button>
          ) : canEdit && !material.active ? (
            <Button variant="tonal" icon="restart-alt" busy={busy} onClick={() => void setActive(true)}>
              Wieder aktivieren
            </Button>
          ) : null
        }
      />

      <Card title="Stammdaten">
        <dl className="gear-facts">
          <div className="gear-fact">
            <dt>Tag-ID</dt>
            {material.tag_id ? <dd className="gear-mono">{material.tag_id}</dd> : <dd>Kein Tag</dd>}
          </div>
          <div className="gear-fact">
            <dt>Materialtyp</dt>
            <dd>{material.material_type_name}</dd>
          </div>
          <div className="gear-fact">
            <dt>Hergestellt</dt>
            <dd>{material.production_date ? formatMonth(material.production_date) : 'Keine Angabe'}</dd>
          </div>
          <div className="gear-fact">
            <dt>Erfasst am</dt>
            <dd>{formatDate(material.created_at)}</dd>
          </div>
          {material.info && (
            <div className="gear-fact gear-fact-wide">
              <dt>Notiz</dt>
              <dd>{material.info}</dd>
            </div>
          )}
        </dl>
      </Card>

      {type && hasProductData(type) && <ProductCard type={type} typesHref={link(path('/typen'))} />}

      <Card
        title="Prüfhistorie"
        subtitle={checks.length > 0 ? `${checks.length} ${checks.length === 1 ? 'Prüfung' : 'Prüfungen'}` : undefined}
      >
        {material.history_missing && (
          <Notice variant="info">
            Ohne Verbindung ist von diesem Material nur der Listeneintrag auf dem Gerät. Frühere
            Prüfungen und verknüpfte Teile erscheinen, sobald der Server wieder erreichbar ist.
          </Notice>
        )}
        {(!material.history_missing || checks.length > 0) && <CheckTimeline checks={checks} />}
      </Card>

      {((material.active && canEdit) || linked.length > 0) && (
        <Card
          title="Gehört zusammen mit"
          subtitle={linked.length > 0 ? 'Teile, die zusammen verwendet und geprüft werden.' : undefined}
          actions={
            material.active &&
            canEdit && (
              <Button size="sm" variant="tonal" icon="add-link" onClick={() => open('link')}>
                Verknüpfen
              </Button>
            )
          }
        >
          {linked.length === 0 ? (
            <p className="muted">
              Nicht verknüpft. Verknüpfe Teile, die zusammen geprüft werden, zum Beispiel die
              Karabiner eines Verbindungsmittels.
            </p>
          ) : (
            <ul className="gear-rows gear-linked">
              {linked.map((other) => (
                <LinkedRow
                  key={other.id}
                  other={other}
                  type={types?.find((t) => t.name === other.material_type_name)}
                  href={link(path(`/material/${other.id}`))}
                  onUnlink={canEdit ? () => void unlink(other) : undefined}
                  busy={busy}
                />
              ))}
            </ul>
          )}
        </Card>
      )}

      {canCheck && (
        // Phones: the main action floats at the bottom, within thumb reach,
        // next to the scan button (which the shell's own FAB would cover).
        <div className="gear-dock">
          <Button size="lg" icon="fact-check" className="gear-dock-main" onClick={() => open('check')}>
            Prüfung erfassen
          </Button>
          <ScanAction variant="compact" />
        </div>
      )}

      {dialog === 'check' && (
        <CheckSheet
          materialId={id}
          materialName={name}
          grouped={grouped}
          onClose={() => setDialog(null)}
          onSaved={(result, queued) => {
            setDialog(null)
            snackbar.show(
              queued
                ? `Prüfung für „${name}“ auf diesem Gerät gespeichert. Sie wird übertragen, sobald der Server erreichbar ist.`
                : result === 'Passed'
                  ? `Prüfung gespeichert: „${name}“ bestanden.`
                  : `„${name}“ ausgesondert und deaktiviert.`,
            )
            reload()
            invalidateGearList()
          }}
        />
      )}

      {dialog === 'link' && (
        <LinkMaterial
          material={material}
          onClose={() => setDialog(null)}
          onLinked={(other) => {
            setDialog(null)
            snackbar.show(`Mit „${other}“ verknüpft.`)
            reload()
            invalidateGearList()
          }}
        />
      )}

      {dialog === 'edit' && types && (
        <MaterialForm
          types={types}
          material={material}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            setMaterial(saved)
            setDialog(null)
            snackbar.show('Änderungen gespeichert.')
            invalidateGearList()
          }}
        />
      )}

      <ConfirmDialog
        open={dialog === 'deactivate'}
        title="Material deaktivieren?"
        confirmLabel="Deaktivieren"
        busy={busy}
        error={actionError}
        onConfirm={() => setActive(false)}
        onCancel={() => setDialog(null)}
      >
        „{name}“ gilt danach als nicht mehr im Einsatz
        {grouped ? ' und wird aus seiner Gruppe entfernt' : ''}. Die Prüfhistorie bleibt erhalten, und
        du kannst es jederzeit wieder aktivieren.
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'delete'}
        title="Material löschen?"
        confirmLabel="Endgültig löschen"
        danger
        busy={busy}
        error={actionError}
        onConfirm={remove}
        onCancel={() => setDialog(null)}
      >
        „{name}“ wird mit seiner gesamten Prüfhistorie endgültig gelöscht. Das lässt sich nicht
        rückgängig machen. Für ausgesondertes Material ist Deaktivieren meist die bessere Wahl, weil
        die Nachweise erhalten bleiben.
      </ConfirmDialog>
    </div>
  )
}

interface StatusHeroProps {
  status: GearStatus
  type: MaterialType | undefined
  latest: Check | undefined
  productionDate: string
  active: boolean
  action: ReactNode
}

/** The answer to "may I use this, and when is it due?" in one tonal block. */
function StatusHero({ status, type, latest, productionDate, active, action }: StatusHeroProps) {
  const look = stateLook[status.state]
  const days = status.days
  let headline: string
  let sentence: string
  switch (status.state) {
    case 'overdue':
      headline = 'Prüfung überfällig'
      sentence =
        days !== null
          ? `Fällig war sie ${days === -1 ? 'gestern' : `vor ${-days} Tagen`}. Erst nach einer bestandenen Prüfung wieder verwenden.`
          : 'Erst nach einer bestandenen Prüfung wieder verwenden.'
      break
    case 'due-soon':
      headline = days === 0 ? 'Heute fällig' : 'Bald fällig'
      sentence = days !== null && days > 0 ? `Die nächste Prüfung ist ${relativeDays(days)} fällig.` : 'Die Prüfung ist heute fällig.'
      break
    case 'ok':
      headline = 'Einsatzbereit'
      sentence = days !== null ? `Die nächste Prüfung ist ${relativeDays(days)} fällig.` : ''
      break
    case 'no-interval':
      headline = latest ? 'Im Einsatz' : 'Noch nicht geprüft'
      sentence = type
        ? `Für „${type.name}“ ist kein Prüfintervall festgelegt.`
        : 'Für diesen Typ ist kein Prüfintervall festgelegt.'
      break
    case 'discarded':
      headline = 'Ausgesondert'
      sentence = 'Nicht mehr verwenden. Das Teil wurde bei einer Prüfung ausgesondert.'
      break
    case 'inactive':
      headline = 'Nicht im Einsatz'
      sentence = 'Das Teil ist deaktiviert und wird nicht mehr geprüft.'
      break
  }

  const end = active ? lifespanEnd(productionDate, type?.lifespan_years) : null
  const endDays = end ? daysFromToday(end) : null
  const monthYear = end?.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })

  return (
    <section className={`gear-hero gear-tone-${look.tone}`} aria-labelledby="gear-hero-title">
      <div className="gear-hero-head">
        <span className={`gear-hero-icon gear-tile-${status.state}`} aria-hidden="true">
          <Icon name={look.icon} size={32} />
        </span>
        <div className="gear-hero-text">
          <h2 id="gear-hero-title" className="gear-hero-title">
            {headline}
          </h2>
          {sentence && <p className="gear-hero-sentence">{sentence}</p>}
        </div>
      </div>

      <dl className="gear-hero-dates">
        <div className="gear-hero-date">
          <dt>Letzte Prüfung</dt>
          <dd className="gear-hero-value">{latest ? formatDate(latest.date) : '–'}</dd>
          {latest && (
            <dd className="gear-hero-note">
              {checkResultLabel[latest.result]}
              {latest.checked_by_name ? ` · ${latest.checked_by_name}` : ''}
            </dd>
          )}
        </div>
        <div className="gear-hero-date">
          <dt>Nächste Prüfung</dt>
          <dd className="gear-hero-value">
            {active && status.next ? formatDate(status.next.toISOString()) : '–'}
          </dd>
          <dd className="gear-hero-note">
            {!active
              ? 'Nicht mehr nötig'
              : days !== null
                ? relativeDays(days)
                : type?.check_interval_days
                  ? 'Nach der ersten Prüfung'
                  : 'Kein Intervall'}
          </dd>
        </div>
      </dl>

      {end && endDays !== null && endDays < 365 && (
        <p className="gear-hero-warning">
          <Icon name="warning" size={20} />
          <span>
            {endDays < 0
              ? `Die Lebensdauer laut Hersteller ist seit ${monthYear} abgelaufen.`
              : `Die Lebensdauer laut Hersteller endet im ${monthYear}.`}
          </span>
        </p>
      )}

      {action && <div className="gear-hero-action">{action}</div>}
    </section>
  )
}

interface LinkedRowProps {
  other: LinkedMaterial
  type: MaterialType | undefined
  href: string
  onUnlink?: () => void
  busy: boolean
}

function LinkedRow({ other, type, href, onUnlink, busy }: LinkedRowProps) {
  const status = gearStatus(other, type)
  const name = materialName(other)
  const attention = status.state === 'overdue' || status.state === 'inactive' || status.state === 'due-soon'
  return (
    <li className="gear-row">
      <a className="gear-row-link" href={href}>
        <StateTile state={status.state} />
        <span className="gear-row-text">
          <span className="gear-row-title">{name}</span>
          <span className="gear-row-meta">
            {other.material_type_name}
            {other.alt_name && other.tag_id && (
              <>
                {' · '}
                <span className="gear-mono">{other.tag_id}</span>
              </>
            )}
          </span>
        </span>
        {attention && (
          <span className="gear-row-side">
            <StatePill state={status.state} />
          </span>
        )}
      </a>
      {onUnlink && (
        <IconButton
          icon="link-off"
          label={`Verknüpfung mit ${name} lösen`}
          className="gear-row-action"
          disabled={busy}
          onClick={onUnlink}
        />
      )}
    </li>
  )
}

function DetailSkeleton({ back }: { back?: { href: string; label: string } }) {
  return (
    <div className="gear-detail" aria-busy="true">
      <PageHeader title="Material" back={back} />
      <div className="gear-hero gear-tone-neutral">
        <div className="gear-hero-head">
          <Skeleton shape="circle" width={64} height={64} />
          <div className="gear-hero-text">
            <Skeleton width="50%" height={28} />
            <Skeleton width="80%" />
          </div>
        </div>
        <Skeleton shape="rect" height={64} />
      </div>
      <Skeleton shape="rect" height={160} />
      <Skeleton shape="rect" height={220} />
    </div>
  )
}
