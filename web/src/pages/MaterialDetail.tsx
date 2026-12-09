import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ApiError,
  deleteMaterial,
  getMaterial,
  getStoredMaterial,
  removeMaterialFromGroup,
  setMaterialActive,
} from '../api'
import { signal, unlockAudio } from '../feedback'
import { checkLabel, formatDate, formatDay, formatMonth, materialName } from '../format'
import { useMaterialTypes } from '../hooks'
import { onSynced } from '../offline/sync'
import { link, navigate } from '../route'
import { TagSwapDialog } from './gear/TagSwapDialog'
import { useSession } from '../session'
import type { Check, CheckResult, LinkedMaterial, MaterialDetail as Material, MaterialType } from '../types'
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Icon,
  IconButton,
  Menu,
  Notice,
  PageHeader,
  Skeleton,
  useSnackbar,
  type MenuEntry,
} from '../ui'
import { GearLine, LoadFailed, StateMark, StateWord } from './gear/bits'
import { joinParts } from './gear/joinParts'
import { CheckSheet } from './gear/CheckSheet'
import { CheckHistory, Fact, ProductFacts } from './gear/DetailParts'
import { GearList } from './gear/GearList'
import { GroupDialog } from './gear/GroupDialog'
import { PartsSummary } from './gear/PartsSummary'
import { loadGroupMates, recordChecks, targetOf, type GroupMate, type RecordOutcome, type RecordTarget } from './gear/groupCheck'
import { complete, describeOutcome, recorded } from './gear/groupText'
import { invalidateGearList } from './gear/listStore'
import {
  gearLifespan,
  lifespanText,
  lifespanWarns,
  partLifespans,
  partRecords,
  type GearLifespan,
  type PartLifespan,
} from './gear/lifespan'
import { gearStatus, relativeDays, stateLook, statusWord, type GearStatus } from './gear/status'
import { dialogOpen, formatDateTime, SPLIT_QUERY, typingInField, useAudioUnlock, useMedia } from './gear/util'
import { LinkMaterial } from './LinkMaterial'
import { MaterialForm } from './MaterialForm'
import './gear/signOffs.css'

type Dialog = 'check' | 'repair' | 'edit' | 'tag' | 'link' | 'deactivate' | 'delete' | 'leave' | null

/**
 * One piece of gear, usually opened by scanning its tag. The status card at
 * the top answers "may I use this?" and records a passed inspection with one
 * tap (or the "+" key); below follow the data, the inspection history and
 * the group. From 1200 px the gear list stays beside it.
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

/** The linked pieces as the page knows them; null when unknown (offline). */
const knownLinks = (material: Material): GroupMate[] | null =>
  material.history_missing ? null : (material.linked_materials ?? [])

function GearDetail({ id, split }: { id: number; split: boolean }) {
  const { can, path, me, organization } = useSession()
  const canEdit = can('inspector')
  const types = useMaterialTypes()
  const snackbar = useSnackbar()
  const [material, setMaterial] = useState<Material | null>(null)
  // The page shows what the device stored until the server has answered.
  const [answeredFor, setAnsweredFor] = useState<number | null>(null)
  const [loadError, setLoadError] = useState<'missing' | 'failed' | null>(null)
  const [version, setVersion] = useState(0)

  const [dialog, setDialog] = useState<Dialog>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [passing, setPassing] = useState(false)
  // The group question of a one-tap pass.
  const [ask, setAsk] = useState<{ mates: GroupMate[]; groupName?: string } | null>(null)
  const [unlinking, setUnlinking] = useState<LinkedMaterial | null>(null)

  useAudioUnlock()

  useEffect(() => {
    // Opened from further down a list (or by a scan), start at the top.
    if (!split) window.scrollTo(0, 0)
  }, [id, split])

  useEffect(() => {
    let cancelled = false
    let answered = false
    void getStoredMaterial(id).then((stored) => {
      if (cancelled || answered || !stored) return
      // Only fill an empty page or replace other gear; never a newer answer.
      setMaterial((current) => (current && current.id === id ? current : stored))
    })
    getMaterial(id)
      .then((m) => {
        if (cancelled) return
        answered = true
        setMaterial(m)
        setAnsweredFor(m.id)
        setLoadError(null)
      })
      .catch((err) => {
        if (cancelled) return
        answered = true
        setLoadError(err instanceof ApiError && err.status === 404 ? 'missing' : 'failed')
      })
    return () => {
      cancelled = true
    }
  }, [id, version])

  const reload = () => setVersion((v) => v + 1)

  // Inspections recorded offline have reached the server: show its version.
  useEffect(() => onSynced(() => setVersion((v) => v + 1)), [])

  /** Tells what was recorded, with sound, and shows the new state. */
  function announce(outcome: RecordOutcome, result: CheckResult, group: boolean, name: string, repair = false) {
    const done = complete(outcome)
    // An inspection that only waits on this device is not confirmed yet.
    const confirmed = done && outcome.queued.length === 0
    signal(confirmed ? 'success' : recorded(outcome) > 0 ? 'warning' : 'error')
    snackbar.show(
      group || !done
        ? describeOutcome(outcome, result, repair)
        : outcome.queued.length > 0
          ? `Prüfung für „${name}“ auf diesem Gerät gespeichert, wird später übertragen.`
          : repair
            ? `Instandsetzung gespeichert: „${name}“ ist im Einsatz.`
            : result === 'Passed'
              ? `Prüfung gespeichert: „${name}“ bestanden.`
              : `„${name}“ ausgesondert und deaktiviert.`,
    )
    if (recorded(outcome) > 0) {
      reload()
      invalidateGearList()
    }
  }

  /** Records "Bestanden" now for the given pieces. */
  async function recordPass(target: Material, targets: RecordTarget[], group: boolean) {
    setPassing(true)
    try {
      const outcome = await recordChecks(targets, 'Passed', group ? new Date().toISOString() : undefined, {
        inspector: { id: me.user.id, name: me.user.name },
      })
      announce(outcome, 'Passed', group, materialName(target))
    } finally {
      setPassing(false)
      setAsk(null)
    }
  }

  /** One tap: a passed inspection now. Linked gear asks about the group first. */
  async function pass() {
    const current = material
    if (!current || current.id !== id || passing) return
    unlockAudio()
    if (current.group_id !== undefined || current.has_links) {
      setPassing(true)
      try {
        const found = await loadGroupMates(current, organization.id, knownLinks(current))
        if (found && found.mates.length > 0) {
          setAsk({ mates: found.mates, groupName: found.groupName })
          return
        }
      } catch {
        // The group could not be read: record this piece only, like the sheet does offline.
      } finally {
        setPassing(false)
      }
    }
    await recordPass(current, [targetOf(current)], false)
  }

  // "+" records a pass, once per press. Registered once; it reads the
  // current page through a ref, and does nothing while the focus is in a
  // field or any dialog or menu is open.
  const passKey = useRef<() => void>(() => undefined)
  useEffect(() => {
    passKey.current = () => {
      if (canEdit && material?.active && material.id === id && !passing && dialog === null && ask === null) void pass()
    }
  })
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== '+' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
      if (typingInField(event.target) || dialogOpen() || document.querySelector('[role="menu"]')) return
      event.preventDefault()
      passKey.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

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
                Zur Liste
              </Button>
            }
          />
        ) : (
          <LoadFailed onRetry={reload} />
        )}
      </div>
    )
  }

  if (!material) return <DetailSkeleton back={back} />
  const provisional = material.id !== answeredFor

  const name = materialName(material)
  const type = types?.find((t) => t.id === material.material_type_id)
  const checks = newestFirst(material.checks ?? [])
  const latest = checks[0] as Check | undefined
  const lifespan = gearLifespan(material, type)
  // Without the history every part would look like the original one.
  const partLives = material.history_missing ? [] : partLifespans(partRecords(type, checks), material.production_date)
  const status = gearStatus(material, type, latest?.result)
  const linked = material.linked_materials ?? []
  const groupId = material.group_id ?? linked[0]?.group_id
  const grouped = groupId !== undefined
  const canCheck = canEdit && material.active

  const setActive = (active: boolean) =>
    run(async () => {
      setMaterial(await setMaterialActive(id, active))
      invalidateGearList()
      snackbar.show(active ? `„${name}“ ist wieder aktiv.` : `„${name}“ deaktiviert.`)
    }, 'Status nicht geändert.')

  const remove = () =>
    run(async () => {
      await deleteMaterial(id)
      invalidateGearList()
      snackbar.show(`„${name}“ gelöscht.`)
      navigate(path('/material'))
    }, 'Nicht gelöscht.')

  /** Takes a piece out of the group, after the confirmation. Groups below two members dissolve. */
  async function unlink(piece: { id: number; name: string }, group: number) {
    setBusy(true)
    try {
      await removeMaterialFromGroup(piece.id, group)
      snackbar.show(`„${piece.name}“ aus der Gruppe gelöst.`)
      reload()
      invalidateGearList()
      setUnlinking(null)
      setDialog(null)
    } catch {
      setActionError('Nicht gelöst.')
    } finally {
      setBusy(false)
    }
  }

  const menuItems: MenuEntry[] = [
    { key: 'tag', label: 'Tag wechseln', icon: 'swap', onSelect: () => open('tag') },
    ...(material.active
      ? [{ key: 'link', label: 'Mit Material verknüpfen', icon: 'add-link' as const, onSelect: () => open('link') }]
      : []),
    ...(grouped
      ? [{ key: 'leave', label: 'Aus Gruppe lösen', icon: 'link-off' as const, onSelect: () => open('leave') }]
      : []),
    material.active
      ? { key: 'deactivate', label: 'Deaktivieren', icon: 'block', onSelect: () => open('deactivate') }
      : { key: 'activate', label: 'Wieder aktivieren', icon: 'restart-alt', onSelect: () => void setActive(true) },
    'divider',
    { key: 'delete', label: 'Löschen', icon: 'delete', danger: true, onSelect: () => open('delete') },
  ]

  return (
    <div className="gear-detail">
      <PageHeader
        title={name}
        back={back}
        subtitle={joinParts(
          material.material_type_name,
          material.tag_id ? <span className="gear-mono">{material.tag_id}</span> : 'ohne Tag',
        )}
        actions={
          canEdit && (
            <>
              <IconButton icon="edit" label="Bearbeiten" onClick={() => open('edit')} />
              <Menu
                label="Weitere Aktionen"
                align="end"
                items={menuItems}
                trigger={(props) => <IconButton icon="more-vert" label="Weitere Aktionen" {...props} />}
              />
            </>
          )
        }
      />

      <StatusCard
        status={status}
        type={type}
        latest={latest}
        lifespan={lifespan}
        parts={partLives}
        active={material.active}
      >
        {canCheck ? (
          <>
            <Button
              size="lg"
              icon="check"
              className="gear-pass"
              busy={passing}
              title="Taste +"
              aria-keyshortcuts="+"
              onClick={() => void pass()}
            >
              Bestanden
            </Button>
            <Button size="lg" variant="tonal" icon="fact-check" onClick={() => open('check')} disabled={passing}>
              Prüfung erfassen
            </Button>
          </>
        ) : canEdit && !material.active ? (
          <>
            <Button variant="tonal" icon="build" onClick={() => open('repair')} disabled={busy}>
              Instand gesetzt
            </Button>
            <Button variant="text" icon="restart-alt" busy={busy} onClick={() => void setActive(true)}>
              Wieder aktivieren
            </Button>
          </>
        ) : null}
      </StatusCard>

      <section className="gear-section" aria-labelledby="gear-history-title">
        <h2 id="gear-history-title" className="gear-section-title">
          Prüfhistorie
          {checks.length > 0 && (
            <span className="gear-section-count">
              {checks.length} {checks.length === 1 ? 'Prüfung' : 'Prüfungen'}
            </span>
          )}
        </h2>
        {material.history_missing && provisional && <Skeleton width="60%" />}
        {material.history_missing && !provisional && (
          <Notice variant="info">Ohne Verbindung ist von diesem Material nur der Listeneintrag auf dem Gerät.</Notice>
        )}
        {(!material.history_missing || checks.length > 0) && <CheckHistory checks={checks} />}
      </section>

      {(!material.history_missing || checks.length > 0) && (
        <PartsSummary
          type={type}
          checks={checks}
          productionDate={material.production_date}
          historyKnown={!material.history_missing}
        />
      )}

      {linked.length > 0 && (
        <section className="gear-section" aria-labelledby="gear-group-title">
          <h2 id="gear-group-title" className="gear-section-title">
            {linked.find((l) => l.group_name)?.group_name ? 'Gruppe' : 'Gehört zusammen mit'}
            <span className="gear-section-count">{linked.length + 1} Teile</span>
            {material.active && canEdit && (
              <IconButton icon="add-link" label="Verknüpfen" size="sm" className="gear-section-action" onClick={() => open('link')} />
            )}
          </h2>
          <ul className="gear-lines">
            {linked.map((other) => (
              <LinkedRow
                key={other.id}
                other={other}
                type={types?.find((t) => t.name === other.material_type_name)}
                href={link(path(`/material/${other.id}`))}
                onUnlink={
                  canEdit
                    ? () => {
                        setActionError(null)
                        setUnlinking(other)
                      }
                    : undefined
                }
              />
            ))}
          </ul>
          {canEdit && (
            <Button variant="text" size="sm" icon="link-off" onClick={() => open('leave')}>
              Dieses Teil aus der Gruppe lösen
            </Button>
          )}
        </section>
      )}

      <section className="gear-section" aria-labelledby="gear-data-title">
        <h2 id="gear-data-title" className="gear-section-title">
          Daten
        </h2>
        <dl className="gear-facts">
          <Fact label="Tag-ID">{material.tag_id ? <span className="gear-mono">{material.tag_id}</span> : 'Kein Tag'}</Fact>
          {material.serial_number && (
            <Fact label="Seriennummer">
              <span className="gear-mono">{material.serial_number}</span>
            </Fact>
          )}
          <Fact label="Typ">{material.material_type_name}</Fact>
          {material.collection_name && <Fact label="Sammlung">{material.collection_name}</Fact>}
          <Fact label="Hergestellt">{material.production_date ? formatMonth(material.production_date) : '–'}</Fact>
          {(material.first_use_date || type?.lifespan_from === 'first_use') && (
            <Fact label="Erstbenutzung">{formatDay(material.first_use_date)}</Fact>
          )}
          <Fact label="Erfasst">{formatDate(material.created_at)}</Fact>
          {material.info && (
            <Fact label="Notiz" wide>
              {material.info}
            </Fact>
          )}
          {type && <ProductFacts type={type} />}
        </dl>
      </section>

      {(dialog === 'check' || dialog === 'repair') && (
        <CheckSheet
          material={material}
          repairOnly={dialog === 'repair'}
          onClose={() => setDialog(null)}
          onPartlySaved={() => {
            reload()
            invalidateGearList()
          }}
          onSaved={({ result, repair, outcome, group }) => {
            setDialog(null)
            announce(outcome, result, group, name, repair)
          }}
        />
      )}

      {ask && (
        <GroupDialog
          result="Passed"
          scanned={material}
          mates={ask.mates.map((piece) => ({ piece }))}
          groupName={ask.groupName}
          types={types}
          busy={passing}
          onOnly={() => void recordPass(material, [targetOf(material)], false)}
          onAll={() => void recordPass(material, [targetOf(material), ...ask.mates.map(targetOf)], true)}
          onCancel={() => setAsk(null)}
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

      {dialog === 'tag' && (
        <TagSwapDialog
          material={material}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            setMaterial(saved)
            setDialog(null)
            snackbar.show(`Tag gewechselt: ${saved.tag_id}`)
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
            snackbar.show('Gespeichert.')
            invalidateGearList()
          }}
        />
      )}

      <ConfirmDialog
        open={unlinking !== null}
        title={`„${unlinking ? materialName(unlinking) : ''}“ aus der Gruppe lösen?`}
        confirmLabel="Lösen"
        busy={busy}
        error={actionError}
        onConfirm={() => unlinking && void unlink({ id: unlinking.id, name: materialName(unlinking) }, unlinking.group_id)}
        onCancel={() => setUnlinking(null)}
      >
        Eine Gruppe mit nur einem Teil löst sich auf.
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'leave'}
        title={`„${name}“ aus der Gruppe lösen?`}
        confirmLabel="Lösen"
        busy={busy}
        error={actionError}
        onConfirm={() => groupId !== undefined && void unlink({ id: material.id, name }, groupId)}
        onCancel={() => setDialog(null)}
      >
        Eine Gruppe mit nur einem Teil löst sich auf.
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'deactivate'}
        title="Material deaktivieren?"
        confirmLabel="Deaktivieren"
        busy={busy}
        error={actionError}
        onConfirm={() => setActive(false)}
        onCancel={() => setDialog(null)}
      >
        Nicht mehr im Einsatz{grouped ? ', wird aus der Gruppe entfernt' : ''}. Die Historie bleibt.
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
        „{name}“ und seine Prüfhistorie werden endgültig gelöscht.
      </ConfirmDialog>
    </div>
  )
}

interface StatusCardProps {
  status: GearStatus
  type: MaterialType | undefined
  latest: Check | undefined
  /** The end of the gear's lifespan, if it has one. */
  lifespan: GearLifespan | null
  /** The lifespans of its spare parts. */
  parts: PartLifespan[]
  active: boolean
  /** The actions: pass, the inspection sheet, or reactivation. */
  children: ReactNode
}

/** The answer to "may I use this, and when is it due?" with the actions, in one tinted card. */
function StatusCard({ status, type, latest, lifespan, parts, active, children }: StatusCardProps) {
  const look = stateLook[status.state]
  const days = status.days
  const headline: Record<GearStatus['state'], string> = {
    overdue: 'Überfällig',
    'due-soon': days === 0 ? 'Heute fällig' : 'Bald fällig',
    ok: 'Einsatzbereit',
    'no-interval': latest ? 'Im Einsatz' : 'Noch nicht geprüft',
    discarded: 'Ausgesondert',
    inactive: 'Nicht im Einsatz',
  }

  // Lifespans only warn about gear in use, the gear's own first.
  const warnings: string[] = []
  if (active && lifespan && lifespanWarns(lifespan.end)) {
    warnings.push(
      lifespanText(lifespan.end) + (lifespan.from === 'production_instead' ? ' (ab Herstellung, Erstbenutzung fehlt)' : ''),
    )
  }
  for (const part of active ? parts : []) {
    if (lifespanWarns(part.end)) {
      warnings.push(`${part.name}${part.original ? ' (Originalteil)' : ''}: ${lifespanText(part.end)}`)
    }
  }
  const next =
    !active
      ? '–'
      : status.next
        ? `${formatDate(status.next.toISOString())}${days !== null ? ` · ${relativeDays(days)}` : ''}`
        : type?.check_interval_days
          ? 'nach der ersten Prüfung'
          : 'kein Intervall'

  return (
    <section className={`gear-status gear-tone-${look.tone}`} aria-labelledby="gear-status-title">
      <h2 id="gear-status-title" className="gear-status-title">
        <Icon name={look.icon} size={28} filled />
        <span>{headline[status.state]}</span>
      </h2>
      <dl className="gear-status-dates">
        <div>
          <dt>Letzte</dt>
          <dd>
            {latest
              ? joinParts(formatDateTime(latest.date), checkLabel(latest), latest.checked_by_name)
              : '–'}
          </dd>
        </div>
        <div>
          <dt>Nächste</dt>
          <dd>{next}</dd>
        </div>
      </dl>
      {/* Missing in details stored offline before sign-offs existed. */}
      {latest?.sign_off && (
        <p className="signoff-status">
          <Icon name="verified" size={18} filled />
          <span>
            Abgenommen von {latest.sign_off.signer_name} am {formatDate(latest.sign_off.signed_at)}
            {latest.sign_off.signer_company && ` · ${latest.sign_off.signer_company}`}
          </span>
        </p>
      )}
      {warnings.map((warning) => (
        <p key={warning} className="gear-status-warning">
          <Icon name="warning" size={18} filled />
          <span>{warning}</span>
        </p>
      ))}
      {children && <div className="gear-status-actions">{children}</div>}
    </section>
  )
}

interface LinkedRowProps {
  other: LinkedMaterial
  type: MaterialType | undefined
  href: string
  onUnlink?: () => void
}

function LinkedRow({ other, type, href, onUnlink }: LinkedRowProps) {
  const status = gearStatus(other, type)
  const name = materialName(other)
  return (
    <GearLine
      href={href}
      mark={<StateMark state={status.state} />}
      title={name}
      sub={joinParts(
        <StateWord key="s" tone={stateLook[status.state].tone}>
          {statusWord(status, Boolean(other.last_check_date))}
        </StateWord>,
        other.material_type_name,
        other.alt_name && other.tag_id && <span className="gear-mono">{other.tag_id}</span>,
      )}
      action={onUnlink && <IconButton icon="link-off" label={`${name} aus der Gruppe lösen`} onClick={onUnlink} />}
    />
  )
}

function DetailSkeleton({ back }: { back?: { href: string; label: string } }) {
  return (
    <div className="gear-detail" aria-busy="true">
      <PageHeader title="Material" back={back} />
      <Skeleton shape="rect" height={168} />
      <Skeleton shape="rect" height={220} />
    </div>
  )
}
