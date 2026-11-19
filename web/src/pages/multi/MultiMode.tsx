import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { materialName, today } from '../../format'
import { useMaterialTypes } from '../../hooks'
import { link, navigate, useRouteQuery } from '../../route'
import { nfcSupported, watchNfcTags } from '../../scanner'
import { useSession } from '../../session'
import type { MaterialType } from '../../types'
import { ButtonGroup, ConfirmDialog, Icon, IconButton, Menu, type IconName, type MenuEntry } from '../../ui'
import { MaterialForm } from '../MaterialForm'
import '../gear/gear.css'
import { GroupDialog } from '../gear/GroupDialog'
import { NewTypeFlow } from '../gear/NewTypeFlow'
import { CameraPanel } from './CameraPanel'
import { signal, unlockAudio, type FeedbackKind } from './feedback'
import {
  doneKey,
  hasUpdate,
  MODES,
  modeFromSlug,
  modeLabel,
  tally,
  tallyParts,
  type EntryStatus,
  type LogEntry,
  type Mode,
} from './logic'
import { answerGroup, processScan, undoDiscard, type GroupQuestion, type Processed } from './process'
import {
  addEntry,
  changeSettings,
  clearLog,
  forgetDone,
  getMultiState,
  multiOwner,
  updateEntry,
  useMultiState,
  type MultiSettings,
} from './store'
import './multi.css'

const modeIcon: Record<Mode, IconName> = {
  pass: 'check-circle',
  discard: 'cancel',
  create: 'library-add',
  update: 'edit-note',
}

const statusLook: Record<EntryStatus, { icon: IconName; label: string; feedback: FeedbackKind }> = {
  success: { icon: 'check-circle', label: 'OK', feedback: 'success' },
  warning: { icon: 'warning', label: 'Warnung', feedback: 'warning' },
  error: { icon: 'error', label: 'Fehler', feedback: 'error' },
  undone: { icon: 'undo', label: 'Rückgängig', feedback: 'success' },
}

const timeFormat = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** What is missing before scanning can start in this mode, as a placeholder; or null. */
function missing(settings: MultiSettings): string | null {
  if (settings.mode === 'create' && settings.createTypeId === null) return 'Erst Typ wählen'
  if (settings.mode === 'update' && !hasUpdate(settings.update)) return 'Erst Änderung wählen'
  return null
}

/** Whether keys typed now belong to another control and not to the tag field. */
function typingElsewhere(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}


type Piece = { id: number; tag_id: string; alt_name: string; material_type_name: string }

/**
 * The Multimodus (#/o/:org/multi): a dense work screen for many pieces in a
 * row. Every scan (camera, NFC, hand scanner, keyboard) is processed right
 * away in the chosen mode. The controls sit on one phone screen; the log
 * takes the rest of the height and scrolls on its own.
 */
export function MultiMode() {
  const { me, organization, path, can } = useSession()
  const owner = multiOwner(me.user.id, organization.id)
  const { settings, entries } = useMultiState(owner)
  const loadedTypes = useMaterialTypes()
  const [addedTypes, setAddedTypes] = useState<MaterialType[]>([])
  const types = loadedTypes
    ? [...loadedTypes, ...addedTypes.filter((a) => !loadedTypes.some((t) => t.id === a.id))]
    : null
  const query = useRouteQuery()

  const [tag, setTag] = useState('')
  const [working, setWorking] = useState(0)
  const [freshId, setFreshId] = useState<string | null>(null)
  const [question, setQuestion] = useState<{ q: GroupQuestion; answer: (all: boolean | null) => void } | null>(null)
  const [creating, setCreating] = useState<{ tag: string; entryId: string } | null>(null)
  const [newType, setNewType] = useState<{ start: 'catalog' | 'own'; target: 'create' | 'update' } | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [nfcOn, setNfcOn] = useState(false)
  // Whether the user tapped the tag field to type by hand.
  const [typing, setTyping] = useState(false)
  const [nfcFailed, setNfcFailed] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const typesRef = useRef<MaterialType[] | null>(types)
  const withNfc = nfcSupported()

  useEffect(() => {
    typesRef.current = types
  })

  // The screen is exactly as high as the space between the bars, so the
  // log scrolls inside and the controls never leave the screen.
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const fit = () => {
      const top = root.getBoundingClientRect().top + window.scrollY
      const bar = document.querySelector<HTMLElement>('.nav-bar')
      const bottom = bar ? bar.getBoundingClientRect().height : 16
      root.style.height = `${Math.max(400, window.innerHeight - top - bottom - 8)}px`
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  // "?modus=aendern" picks the mode, e.g. coming from the bulk edit page.
  useEffect(() => {
    if (!query) return
    const mode = modeFromSlug(new URLSearchParams(query).get('modus'))
    if (mode) changeSettings(owner, { mode })
    navigate(path('/multi'), { replace: true })
  }, [query, owner, path])

  // The last result is highlighted for a moment, then stays as a calm line.
  useEffect(() => {
    if (!freshId) return
    const timer = setTimeout(() => setFreshId(null), 2500)
    return () => clearTimeout(timer)
  }, [freshId])

  const show = useCallback(
    ({ entry, doneKeys }: Processed) => {
      addEntry(owner, entry, doneKeys)
      signal(statusLook[entry.status].feedback)
      setFreshId(entry.id)
    },
    [owner],
  )

  /**
   * Processes scans one after another, so the five-minute rule sees each
   * result. While a group question is open, later scans wait in this queue.
   */
  const enqueue = useCallback(
    (raw: string) => {
      const value = raw.trim()
      if (!value) return
      setWorking((n) => n + 1)
      const context = () => {
        const current = getMultiState(owner)
        return {
          organizationId: organization.id,
          inspector: { id: me.user.id, name: me.user.name },
          settings: current.settings,
          types: typesRef.current ?? [],
          done: current.done,
          now: Date.now(),
        }
      }
      queue.current = queue.current
        .then(async () => {
          const first = await processScan(value, context())
          if (first.kind === 'done') {
            show(first)
            return
          }
          signal('warning')
          const all = await new Promise<boolean | null>((resolve) => setQuestion({ q: first, answer: resolve }))
          setQuestion(null)
          if (all === null) {
            show({
              kind: 'done',
              entry: { ...first.base, status: 'warning', title: 'Abgebrochen', text: 'nichts erfasst', material: { id: first.material.id, name: materialName(first.material), tag: first.material.tag_id, type: first.material.material_type_name } },
              doneKeys: [],
            })
          } else {
            show(await answerGroup(first, all, { ...context(), now: first.base.at }))
          }
          inputRef.current?.focus({ preventScroll: true })
        })
        .catch(() => {
          const now = Date.now()
          show({
            kind: 'done',
            entry: {
              id: `${now.toString(36)}-x`,
              at: now,
              tag: value,
              mode: getMultiState(owner).settings.mode,
              status: 'error',
              title: 'Fehler',
              text: 'nichts erfasst',
              affected: 0,
            },
            doneKeys: [],
          })
        })
        .finally(() => setWorking((n) => n - 1))
    },
    [owner, organization.id, me.user.id, me.user.name, show],
  )

  // Continuous NFC while switched on.
  useEffect(() => {
    if (!nfcOn) return
    const abort = new AbortController()
    watchNfcTags(abort.signal, enqueue, {
      onError: () => {
        if (!abort.signal.aborted) signal('error')
      },
    }).catch(() => {
      if (abort.signal.aborted) return
      setNfcOn(false)
      setNfcFailed(true)
      signal('error')
    })
    return () => abort.abort()
  }, [nfcOn, enqueue])

  // A hand scanner types into whatever has the focus. Keys typed while no
  // other field has it go to the tag field, so no scan is lost.
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1 || event.key === ' ') return
      if (typingElsewhere(event.target) || document.querySelector('dialog[open]')) return
      inputRef.current?.focus()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])

  // A hand scanner types into whatever has the focus, so the tag field takes
  // it back whenever nothing else needs it: after a tap on a button, after a
  // dialog closes, after a scan. Not while NFC is on, where nothing is typed.
  // Keyboard users can still Tab to other controls: the focus only returns
  // when it would otherwise rest on nothing.
  const dialogOpen = question !== null || creating !== null || newType !== null || confirmClear
  useEffect(() => {
    if (nfcOn || dialogOpen) return
    function refocus() {
      // After the current click or blur has settled.
      setTimeout(() => {
        if (document.querySelector('dialog[open], [role="menu"]')) return
        const active = document.activeElement
        if (active && active !== document.body && active !== inputRef.current && typingElsewhere(active)) return
        inputRef.current?.focus({ preventScroll: true })
      }, 0)
    }
    refocus()
    document.addEventListener('pointerup', refocus, true)
    document.addEventListener('focusout', refocus, true)
    return () => {
      document.removeEventListener('pointerup', refocus, true)
      document.removeEventListener('focusout', refocus, true)
    }
  }, [nfcOn, dialogOpen])

  // While the group dialog is open, a hand scanner's keys must neither be
  // lost nor press a button of the dialog: they are collected and the scan
  // joins the queue on Enter. A plain Enter (nothing typed) still works on
  // the focused button.
  const asking = question !== null
  useEffect(() => {
    if (!asking) return
    let typed = ''
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key.length === 1 && event.key !== ' ') {
        typed += event.key
      } else if (event.key === 'Enter' && typed) {
        enqueue(typed)
        typed = ''
      } else {
        return
      }
      event.preventDefault()
      event.stopPropagation()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [asking, enqueue])

  // Sound needs a first touch of the page.
  useEffect(() => {
    const unlock = () => unlockAudio()
    document.addEventListener('pointerdown', unlock, true)
    document.addEventListener('keydown', unlock, true)
    return () => {
      document.removeEventListener('pointerdown', unlock, true)
      document.removeEventListener('keydown', unlock, true)
    }
  }, [])

  const blocked = missing(settings)
  const mode = settings.mode
  const set = (change: Partial<MultiSettings>) => changeSettings(owner, change)
  const setUpdate = (change: Partial<MultiSettings['update']>) =>
    set({ update: { ...getMultiState(owner).settings.update, ...change } })

  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (blocked) return
    enqueue(tag)
    setTag('')
    inputRef.current?.focus()
  }

  async function undo(entry: LogEntry) {
    if (!entry.undo || entry.undo.state === 'busy') return
    updateEntry(owner, entry.id, { undo: { ...entry.undo, state: 'busy' } })
    const result = await undoDiscard(entry.undo)
    const restoredIds = new Set(result.restored.map((p) => p.id))
    const pieces = [entry.material, ...(entry.group ?? [])].filter((p) => p !== undefined)
    forgetDone(
      owner,
      pieces.filter((p) => restoredIds.has(p.id) && p.tag).map((p) => doneKey('discard', p.tag)),
    )
    if (result.failed.length === 0) {
      updateEntry(owner, entry.id, { status: 'undone', title: 'Rückgängig', text: result.text, undo: undefined, queued: false })
      signal('success')
    } else {
      updateEntry(owner, entry.id, {
        text: result.text,
        affected: entry.affected - result.restored.length,
        undo: { ...entry.undo, pieces: result.failed, state: 'failed' },
      })
      signal('error')
    }
  }

  function created(tagId: string, entryId: string, material: Piece) {
    const now = Date.now()
    show({
      kind: 'done',
      entry: {
        id: `${now.toString(36)}-c`,
        at: now,
        tag: tagId,
        mode: 'create',
        status: 'success',
        title: 'Angelegt',
        text: `${material.material_type_name} · bestanden`,
        material: { id: material.id, name: materialName(material), tag: material.tag_id, type: material.material_type_name },
        affected: 1,
      },
      // A new piece comes with a passed inspection.
      doneKeys: [doneKey('create', tagId), doneKey('pass', tagId)],
    })
    updateEntry(owner, entryId, { action: undefined, text: 'danach angelegt' })
  }

  const last = entries[0]
  const counts = tallyParts(tally(entries))
  const waiting = Math.max(0, working - (question ? 1 : 0))

  const typeActions = (target: 'create' | 'update') =>
    can('admin') && (
      <Menu
        label="Typ anlegen"
        align="end"
        items={[
          { key: 'catalog', label: 'Aus Katalog', icon: 'menu-book', onSelect: () => setNewType({ start: 'catalog', target }) },
          { key: 'own', label: 'Neuer Typ', icon: 'add', onSelect: () => setNewType({ start: 'own', target }) },
        ]}
        trigger={(props) => <IconButton icon="add" label="Typ anlegen" variant="tonal" {...props} />}
      />
    )

  const menu: MenuEntry[] = [
    { key: 'bulk', label: 'Mehrere Teile ändern', icon: 'edit-note', href: link(path('/material/aendern')) },
    {
      key: 'clear',
      label: 'Protokoll leeren',
      icon: 'delete',
      disabled: entries.length === 0,
      onSelect: () => setConfirmClear(true),
    },
  ]

  const typeOptions = (types ?? []).map((t) => (
    <option key={t.id} value={t.id}>
      {t.name}
    </option>
  ))

  return (
    <div ref={rootRef} className={`multi multi-mode-${mode}`}>
      <h1 className="visually-hidden">Multimodus</h1>
      <div className="multi-controls">
        <ModeBar value={mode} onChange={(next) => set({ mode: next })} />

        {mode === 'discard' && (
          <p className="multi-alarm" role="note">
            <Icon name="warning" size={18} filled />
            <span>Jeder Scan sondert sofort aus</span>
          </p>
        )}

        {mode === 'create' && (
          <div className="multi-row">
            <MiniField label="Typ" grow invalid={settings.createTypeId === null}>
              <select
                value={settings.createTypeId ?? ''}
                onChange={(e) => set({ createTypeId: e.target.value ? Number(e.target.value) : null })}
                required
              >
                <option value="" disabled>
                  wählen
                </option>
                {typeOptions}
              </select>
            </MiniField>
            {typeActions('create')}
            <MiniField label="Hergestellt">
              <input
                type="month"
                max={today().slice(0, 7)}
                value={settings.createMonth}
                onChange={(e) => set({ createMonth: e.target.value })}
              />
            </MiniField>
          </div>
        )}

        {mode === 'update' && (
          <>
            <div className="multi-row">
              <MiniField label="Typ" grow>
                <select
                  value={settings.update.typeId ?? ''}
                  onChange={(e) => setUpdate({ typeId: e.target.value ? Number(e.target.value) : null })}
                >
                  <option value="">unverändert</option>
                  {typeOptions}
                </select>
              </MiniField>
              {typeActions('update')}
              <MiniField label="Hergestellt">
                <input
                  type="month"
                  max={today().slice(0, 7)}
                  value={settings.update.month}
                  onChange={(e) => setUpdate({ month: e.target.value })}
                />
              </MiniField>
            </div>
            <div className="multi-row">
              <MiniField label="Notiz" grow invalid={!hasUpdate(settings.update)}>
                <input
                  type="text"
                  value={settings.update.info}
                  maxLength={500}
                  placeholder="unverändert"
                  onChange={(e) => setUpdate({ info: e.target.value })}
                />
              </MiniField>
            </div>
          </>
        )}

        <form className="multi-row multi-input" onSubmit={submit}>
          <MiniField label="Tag-ID" grow large hideLabel icon="qr-code-scanner">
            <input
              ref={inputRef}
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder={blocked ?? 'Tag-ID scannen'}
              disabled={blocked !== null}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="go"
              // The field holds the focus for hand scanners, which must not
              // bring up the phone's keyboard. A tap on the field does.
              inputMode={typing ? 'text' : 'none'}
              // Hand scanners end a code with Enter. Handled here and not left
              // to the form: without a submit button browsers do not agree on
              // whether Enter submits.
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                submit()
              }}
              onPointerDown={() => setTyping(true)}
              onBlur={() => setTyping(false)}
              className="multi-tag"
            />
          </MiniField>
          <IconButton
            icon="photo-camera"
            label="Kamera"
            variant={settings.camera ? 'filled' : 'outlined'}
            className="multi-toggle"
            aria-pressed={settings.camera}
            onClick={() => set({ camera: !settings.camera })}
          />
          {withNfc && (
            <IconButton
              icon="nfc"
              label={nfcFailed ? 'NFC startet nicht' : 'NFC'}
              variant={nfcOn ? 'filled' : 'outlined'}
              aria-pressed={nfcOn}
              className={nfcFailed ? 'multi-toggle multi-failed' : 'multi-toggle'}
              onClick={() => {
                setNfcFailed(false)
                setNfcOn((on) => !on)
              }}
            />
          )}
        </form>

        {settings.camera && <CameraPanel onCode={enqueue} onStop={() => set({ camera: false })} />}

        <ResultLine entry={last} fresh={last !== undefined && last.id === freshId} working={working > 0} mode={mode} />
      </div>

      <section className="multi-log" aria-label="Protokoll">
        <div className="multi-log-head">
          <p className="multi-tally">
            {counts.length === 0
              ? 'Protokoll'
              : counts.map((part, index) => (
                  <span key={part.key} className={`multi-tally-part is-${part.key}`}>
                    {index > 0 && <span aria-hidden="true"> · </span>}
                    {part.text}
                  </span>
                ))}
          </p>
          <Menu
            label="Weitere Aktionen"
            align="end"
            items={menu}
            trigger={(props) => <IconButton icon="more-vert" label="Weitere Aktionen" size="sm" {...props} />}
          />
        </div>
        {entries.length === 0 && <p className="multi-empty">Noch keine Scans</p>}
        <ol className="multi-entries" aria-label="Scans, neueste zuerst" hidden={entries.length === 0}>
          {entries.map((entry) => (
            <LogRow
              key={entry.id}
              entry={entry}
              path={path}
              onCreate={() => setCreating({ tag: entry.tag, entryId: entry.id })}
              onUndo={() => void undo(entry)}
            />
          ))}
        </ol>
      </section>

      {question && (
        <GroupDialog
          result={question.q.mode === 'pass' ? 'Passed' : 'Discarded'}
          scanned={question.q.material}
          mates={question.q.mates.map(({ mate, done }) => ({ piece: mate, done }))}
          groupName={question.q.groupName}
          types={types}
          waiting={waiting}
          onOnly={() => question.answer(false)}
          onAll={() => question.answer(true)}
          onCancel={() => question.answer(null)}
        />
      )}

      {creating && types && (
        <MaterialForm
          types={types}
          material={null}
          initialTag={creating.tag}
          onClose={() => setCreating(null)}
          onSaved={(material) => {
            created(creating.tag, creating.entryId, material)
            setCreating(null)
          }}
        />
      )}

      {newType && (
        <NewTypeFlow
          start={newType.start}
          onClose={() => setNewType(null)}
          onCreated={(type) => {
            setAddedTypes((list) => [...list, type])
            if (newType.target === 'create') set({ createTypeId: type.id })
            else setUpdate({ typeId: type.id })
            setNewType(null)
          }}
        />
      )}

      <ConfirmDialog
        open={confirmClear}
        title="Protokoll leeren?"
        confirmLabel="Leeren"
        onConfirm={() => {
          clearLog(owner)
          setConfirmClear(false)
        }}
        onCancel={() => setConfirmClear(false)}
      >
        Erfasstes bleibt gespeichert. Rückgängig und die 5-Minuten-Sperre entfallen.
      </ConfirmDialog>
    </div>
  )
}

/** The four modes as the app's connected button group, the active one in its own color. */
function ModeBar({ value, onChange }: { value: Mode; onChange: (mode: Mode) => void }) {
  return (
    <div className="multi-modes" data-mode={value}>
      <ButtonGroup<Mode>
        label="Modus"
        fullWidth
        options={MODES.map((mode) => ({ value: mode, label: modeLabel[mode] }))}
        value={value}
        onChange={onChange}
      />
    </div>
  )
}

interface MiniFieldProps {
  label: string
  children: ReactNode
  grow?: boolean
  icon?: IconName
  /** Marks a field that must be filled before scanning. */
  invalid?: boolean
  /** The main field of the screen: taller, bigger text. */
  large?: boolean
  /** Keeps the label for screen readers only; the placeholder says it. */
  hideLabel?: boolean
}

/** A compact field: the label sits small inside, so a row stays 48 px high. */
function MiniField({
  label,
  children,
  grow = false,
  icon,
  invalid = false,
  large = false,
  hideLabel = false,
}: MiniFieldProps) {
  const classes = ['multi-field', grow && 'is-grow', invalid && 'is-invalid', icon && 'has-icon', large && 'is-large']
    .filter(Boolean)
    .join(' ')
  return (
    <label className={classes}>
      {icon && <Icon name={icon} size={large ? 22 : 18} className="multi-field-icon" />}
      <span className={hideLabel ? 'visually-hidden' : 'multi-field-label'}>{label}</span>
      {children}
    </label>
  )
}

interface ResultLineProps {
  entry: LogEntry | undefined
  fresh: boolean
  working: boolean
  mode: Mode
}

/** The last result in one line: icon, outcome, piece. Highlighted while new. */
function ResultLine({ entry, fresh, working, mode }: ResultLineProps) {
  if (!entry) {
    return (
      <p className="multi-result is-idle" role="status">
        <Icon name={working ? 'pending-actions' : modeIcon[mode]} size={22} />
        <strong>{working ? '…' : `Bereit: ${modeLabel[mode]}`}</strong>
      </p>
    )
  }
  const look = statusLook[entry.status]
  return (
    <p className={`multi-result is-${entry.status}${fresh ? ' is-fresh' : ''}`} role="status" aria-live="polite">
      <Icon name={look.icon} size={22} filled />
      <strong>{entry.title}</strong>
      <span className="multi-result-name">
        {entry.material?.name ?? entry.tag}
        {entry.material?.type ? ` · ${entry.material.type}` : ''}
        {entry.group && entry.group.length > 0 ? ` +${entry.group.length}` : ''}
      </span>
      {working && <Icon name="pending-actions" size={18} label="verarbeitet weitere" />}
    </p>
  )
}

interface LogRowProps {
  entry: LogEntry
  path: (sub: string) => string
  onCreate: () => void
  onUndo: () => void
}

/**
 * One scan as a list row, the same shape for every outcome: a status icon in
 * front, the piece over one line of details (outcome, material type, tag,
 * time), and a column that is always reserved for the one action that fits.
 * The whole row is tinted by its status, which leaves the width to the text.
 */
function LogRow({ entry, path, onCreate, onUndo }: LogRowProps) {
  const look = statusLook[entry.status]
  const piece = entry.material
  // Outcome first, then what the piece is, then the codes and the time.
  const details = [piece?.type, piece ? entry.tag : undefined, timeFormat.format(entry.at), entry.text].filter(Boolean)
  return (
    <li className={`multi-entry is-${entry.status}`}>
      <Icon name={look.icon} size={22} filled className="multi-entry-icon" />
      <span className="multi-entry-name">
        {piece ? <a href={link(path(`/material/${piece.id}`))}>{piece.name}</a> : entry.tag}
        {entry.queued && <Icon name="cloud-upload" size={16} label="wartet auf Übertragung" />}
      </span>
      <span className="multi-entry-sub" title={details.join(' · ')}>
        <strong className="multi-entry-outcome">{entry.title}</strong>
        {details.map((part) => ` · ${part}`)}
      </span>
      <span className="multi-entry-action">
        {entry.action === 'create' && (
          <IconButton icon="add" label={`${entry.tag} anlegen`} size="sm" variant="tonal" onClick={onCreate} />
        )}
        {entry.action === 'open' && piece && (
          <IconButton icon="chevron-right" label={`${piece.name} öffnen`} size="sm" href={link(path(`/material/${piece.id}`))} />
        )}
        {entry.undo && (
          <IconButton
            icon="undo"
            label={entry.undo.state === 'failed' ? 'Erneut rückgängig machen' : 'Rückgängig'}
            size="sm"
            variant="outlined"
            disabled={entry.undo.state === 'busy'}
            onClick={onUndo}
          />
        )}
      </span>
    </li>
  )
}
