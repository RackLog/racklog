import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { signal } from '../../feedback'
import { CHECK_NOTE_MAX, checkResultLabel, materialName as nameOf, REPAIR_LABEL, today } from '../../format'
import { useMaterialTypes } from '../../hooks'
import { attachPhoto } from '../../photos/pending'
import { PhotoThumb, PhotoViewer } from '../../photos/PhotoView'
import { shrinkPhoto } from '../../photos/shrink'
import { useSession } from '../../session'
import type { CheckResult, MaterialDetail } from '../../types'
import { Button, buttonClass, Chip, Icon, IconButton, Modal, Notice, Skeleton, TextField, type IconName } from '../../ui'
import { loadGroupMates, recordChecks, targetOf } from './groupCheck'
import { complete, describeOutcome, recorded, type GroupMate, type RecordOutcome, type RecordTarget } from './groupText'
import { GroupDialog } from './GroupDialog'
import { isMonth } from './lifespan'
import { pieces } from './util'
import './checkParts.css'

/** What the inspector can record: one of the two results, or a repair, which is stored as a pass. */
type Outcome = CheckResult | 'Repair'

interface Choice {
  value: Outcome
  label: string
  icon: IconName
  look: 'pass' | 'discard' | 'repair'
}

const choices: Choice[] = [
  { value: 'Passed', label: checkResultLabel.Passed, icon: 'check-circle', look: 'pass' },
  { value: 'Discarded', label: checkResultLabel.Discarded, icon: 'cancel', look: 'discard' },
  { value: 'Repair', label: REPAIR_LABEL, icon: 'build', look: 'repair' },
]

/** What was recorded, for the page that opened the sheet. */
export interface CheckSaved {
  result: CheckResult
  /** The inspection documents a repair. */
  repair: boolean
  outcome: RecordOutcome
  /** Whether the whole group was inspected. */
  group: boolean
}

export interface CheckSheetProps {
  /** The gear being inspected, with its linked gear if known. */
  material: MaterialDetail
  /**
   * Only a repair can be recorded, without the choice of a result: for gear
   * that is discarded or deactivated, which the repair puts back into use.
   */
  repairOnly?: boolean
  onClose: () => void
  /** Everything was recorded, on the server or on this device. */
  onSaved: (saved: CheckSaved) => void
  /**
   * Some pieces of a group were recorded and some failed. The sheet stays
   * open to try the failed ones again; the page should show the new state.
   */
  onPartlySaved?: () => void
}

/** The linked pieces as the detail page knows them; null when unknown (offline). */
const knownLinks = (material: MaterialDetail): GroupMate[] | null =>
  material.history_missing ? null : (material.linked_materials ?? [])

const merge = (a: RecordOutcome, b: RecordOutcome): RecordOutcome => ({
  saved: [...a.saved, ...b.saved],
  queued: [...a.queued, ...b.queued],
  failed: b.failed,
})

/**
 * Records an inspection with a result and a date: for discarding, and for
 * an inspection on another day (a pass today is one tap on the detail page).
 * On phones it is a bottom sheet with the choices within thumb reach.
 * Nothing is preselected, so nothing is recorded by accident.
 *
 * For gear in a group of linked gear with other active pieces, saving opens
 * a dialog that lists them and asks whether the result is for this piece
 * only or for the whole group. That question has no default either.
 *
 * Every inspection can carry a note. A repair needs one, unless it names
 * the spare parts of the type that were replaced, and is always for this
 * piece alone.
 *
 * Every inspection can also carry one photo, e.g. of the damage or the new
 * part. It belongs to the inspection of this piece only, also when the whole
 * group is inspected, and is sent after the inspection (see photos/pending.ts).
 */
export function CheckSheet({ material, repairOnly = false, onClose, onSaved, onPartlySaved }: CheckSheetProps) {
  const { me, organization } = useSession()
  const types = useMaterialTypes()
  const formId = useId()
  const resultLabel = useId()
  const name = nameOf(material)
  const noteId = useId()
  const partsLabel = useId()
  const [choice, setChoice] = useState<Outcome | null>(repairOnly ? 'Repair' : null)
  const repair = choice === 'Repair'
  const result: CheckResult | null = choice === null ? null : choice === 'Discarded' ? 'Discarded' : 'Passed'
  const [note, setNote] = useState('')
  const [missingNote, setMissingNote] = useState(false)
  // IDs of the replaced parts. Kept when the choice changes, but only sent with a repair.
  const [picked, setPicked] = useState<number[]>([])
  // Production months of the new parts, by part ID; optional.
  const [partDates, setPartDates] = useState<Record<number, string>>({})
  // Set by a save stopped by a month that is no month.
  const [badMonths, setBadMonths] = useState(false)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const [date, setDate] = useState(today())
  const [editDate, setEditDate] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [missingChoice, setMissingChoice] = useState(false)
  const [asking, setAsking] = useState(false)
  // undefined while loading, null when the group cannot be told offline.
  const [group, setGroup] = useState<{ mates: GroupMate[]; groupName?: string } | null | undefined>(
    undefined,
  )
  // After a partly failed group inspection: what is on record so far, and
  // the pieces still to do.
  const [partial, setPartial] = useState<{ outcome: RecordOutcome; retry: RecordTarget[] } | null>(null)
  const choiceRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [photoError, setPhotoError] = useState(false)
  const [viewing, setViewing] = useState(false)
  // The photo is attached once, also when a partly failed group is retried.
  const photoAttached = useRef(false)

  const grouped = material.group_id !== undefined || material.has_links

  useEffect(() => {
    let cancelled = false
    loadGroupMates(material, organization.id, knownLinks(material)).then(
      (found) => !cancelled && setGroup(found),
      () => !cancelled && setGroup(null),
    )
    return () => {
      cancelled = true
    }
    // The group is read once when the sheet opens; it must not change under the inspector.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The type's spare parts in its order; copies stored by an older version have none.
  const typeParts = types?.find((t) => t.id === material.material_type_id)?.parts ?? []
  const replaced = repair ? typeParts.filter((p) => picked.includes(p.id)) : []
  const offersParts = repair && typeParts.length > 0

  const mates = group?.mates ?? []
  const asksScope = mates.length > 0

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!result) {
      setMissingChoice(true)
      choiceRefs.current[0]?.focus()
      return
    }
    // Where the browser has no month picker, a month is typed as text.
    const typedWrong = replaced.find((p) => partDates[p.id] && !isMonth(partDates[p.id]))
    if (typedWrong) {
      setBadMonths(true)
      document.getElementById(`${formId}-month-${typedWrong.id}`)?.focus()
      return
    }
    if (repair && !note.trim() && replaced.length === 0) {
      setMissingNote(true)
      noteRef.current?.focus()
      return
    }
    if (group === undefined) return
    if (partial) {
      void save(true)
      return
    }
    if (asksScope && !repair) {
      setAsking(true)
      return
    }
    void save(false)
  }

  async function readPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Allow choosing the same photo again.
    event.target.value = ''
    if (!file) return
    setPhotoBusy(true)
    setPhotoError(false)
    try {
      setPhoto(await shrinkPhoto(file))
    } catch {
      setPhotoError(true)
    } finally {
      setPhotoBusy(false)
    }
  }

  /** Hands the photo to the inspection of this piece, once it is recorded or queued. */
  async function keepPhoto(outcome: RecordOutcome) {
    if (!photo || photoAttached.current) return
    const own = [...outcome.saved, ...outcome.queued].find((t) => t.id === material.id)
    if (!own) return
    photoAttached.current = true
    const stored = await attachPhoto(photo, {
      clientId: own.clientId,
      userId: me.user.id,
      organizationId: organization.id,
      materialId: material.id,
    })
    if (!stored) signal('warning')
  }

  async function save(wholeGroup: boolean) {
    if (!result) return
    setAsking(false)
    const targets: RecordTarget[] =
      partial?.retry ?? (wholeGroup ? [targetOf(material), ...mates.map(targetOf)] : [targetOf(material)])

    setBusy(true)
    setError(null)
    // One moment for the whole group. Today without a date: the current
    // time, so the inspection carries it; a single piece leaves it to addCheck.
    const when = date === today() ? (wholeGroup ? new Date().toISOString() : undefined) : date
    try {
      const outcome = await recordChecks(targets, result, when, {
        inspector: { id: me.user.id, name: me.user.name },
        note: note.trim() || undefined,
        repair,
        parts:
          replaced.length > 0
            ? replaced.map(({ id, name: partName }) =>
                partDates[id] ? { id, name: partName, production_date: partDates[id] } : { id, name: partName },
              )
            : undefined,
        onProgress: wholeGroup
          ? (done, all) => setProgress(`Speichere ${Math.min(done + 1, all)} von ${all} …`)
          : undefined,
      })
      const total = partial ? merge(partial.outcome, outcome) : outcome
      await keepPhoto(total)
      if (complete(outcome)) {
        onSaved({ result, repair, outcome: total, group: wholeGroup })
        return
      }
      signal(recorded(total) > 0 ? 'warning' : 'error')
      if (!wholeGroup) {
        setError('Nicht gespeichert. Noch einmal versuchen.')
      } else {
        setPartial({ outcome: total, retry: outcome.failed.map(({ id, name: n, tag }) => ({ id, name: n, tag })) })
        setError(describeOutcome(total, result, repair))
        if (total.saved.length + total.queued.length > 0) onPartlySaved?.()
      }
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  function onRadioKey<T>(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
    values: T[],
    refs: (HTMLButtonElement | null)[],
    pick: (value: T) => void,
  ) {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0
    if (!step) return
    event.preventDefault()
    const next = (index + step + values.length) % values.length
    pick(values[next])
    refs[next]?.focus()
  }

  const discard = result === 'Discarded'
  const locked = busy || partial !== null
  const photoLabel = 'Foto der Prüfung'
  const saveLabel = partial
    ? `${pieces(partial.retry.length)} erneut speichern`
    : !result
      ? 'Speichern'
      : repair
        ? 'Instandsetzung speichern'
        : `${checkResultLabel[result]} speichern`

  return (
    <Modal
      open
      title={repairOnly ? 'Instandsetzung erfassen' : 'Prüfung erfassen'}
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            {partial ? 'Schließen' : 'Abbrechen'}
          </Button>
          <Button
            type="submit"
            form={formId}
            size="lg"
            variant={discard ? 'error' : 'filled'}
            icon={partial ? 'refresh' : discard ? 'cancel' : repair ? 'build' : 'check'}
            busy={busy}
            disabled={group === undefined}
          >
            {saveLabel}
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit}>
        <div className="stack gear-sheet-group">
          <span id={resultLabel} className="gear-sheet-subject">
            {name}
          </span>
          {!repairOnly && (
            <div className="gear-choices" role="radiogroup" aria-labelledby={resultLabel} aria-required="true">
              {choices.map((option, index) => {
                const selected = choice === option.value
                const pick = (value: Outcome) => {
                  setChoice(value)
                  setMissingChoice(false)
                  setMissingNote(false)
                }
                return (
                  <button
                    key={option.value}
                    ref={(element) => {
                      choiceRefs.current[index] = element
                    }}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={locked}
                    tabIndex={selected || (choice === null && index === 0) ? 0 : -1}
                    className={`gear-choice gear-choice-${option.look}${selected ? ' is-selected' : ''}`}
                    onClick={() => pick(option.value)}
                    onKeyDown={(event) =>
                      onRadioKey(event, index, choices.map((c) => c.value), choiceRefs.current, pick)
                    }
                  >
                    <span className="gear-choice-icon" aria-hidden="true">
                      <Icon name={selected ? 'check' : option.icon} size={option.look === 'repair' ? 24 : 28} />
                    </span>
                    <span className="gear-choice-label">{option.label}</span>
                  </button>
                )
              })}
            </div>
          )}
          {missingChoice && (
            <p className="field-note field-error" role="alert">
              Ergebnis wählen
            </p>
          )}
        </div>

        {grouped && group === undefined && (
          <div className="stack gear-sheet-group" aria-busy="true">
            <Skeleton width="60%" />
            <Skeleton shape="rect" height={56} />
          </div>
        )}

        {grouped && group === null && (
          <Notice variant="info">Offline: gilt nur für dieses Teil.</Notice>
        )}

        {editDate ? (
          <TextField
            label="Prüfdatum"
            type="date"
            max={today()}
            value={date}
            onChange={setDate}
            disabled={locked}
            autoFocus
            required
          />
        ) : (
          // Usually it is today. A collapsed row keeps the keyboard and the
          // date picker closed when the sheet opens.
          <div className="gear-sheet-date">
            <Icon name="event" size={20} />
            <span>
              Heute, <strong>{date.split('-').reverse().join('.')}</strong>
            </span>
            <Button variant="text" size="sm" onClick={() => setEditDate(true)} disabled={locked}>
              Ändern
            </Button>
          </div>
        )}
        {offersParts && (
          <div className="field">
            <span id={partsLabel} className="field-label">
              Was wurde getauscht?
            </span>
            <div
              className="check-parts"
              role="group"
              aria-labelledby={partsLabel}
              aria-describedby={missingNote ? `${noteId}-note` : undefined}
            >
              {typeParts.map((part) => (
                <Chip
                  key={part.id}
                  variant="filter"
                  label={part.name}
                  selected={picked.includes(part.id)}
                  disabled={locked}
                  onClick={() => {
                    setPicked((now) =>
                      now.includes(part.id) ? now.filter((id) => id !== part.id) : [...now, part.id],
                    )
                    setMissingNote(false)
                  }}
                />
              ))}
            </div>
          </div>
        )}
        {replaced.length > 0 && (
          <fieldset className="check-part-dates" disabled={locked}>
            <legend className="field-label">Herstellung der neuen Teile (optional)</legend>
            {replaced.map((part) => (
              <TextField
                key={part.id}
                id={`${formId}-month-${part.id}`}
                label={part.name}
                type="month"
                placeholder="JJJJ-MM"
                max={date.slice(0, 7)}
                value={partDates[part.id] ?? ''}
                onChange={(month) => {
                  setPartDates((now) => ({ ...now, [part.id]: month }))
                  setBadMonths(false)
                }}
                error={
                  badMonths && partDates[part.id] && !isMonth(partDates[part.id])
                    ? 'Monat als JJJJ-MM, z. B. 2025-03'
                    : undefined
                }
              />
            ))}
          </fieldset>
        )}
        {/* Only once a result is chosen: a field that is there when the sheet
            opens would take the focus and bring up the keyboard. */}
        {choice !== null && (
          <div className="field gear-sheet-note">
            <label htmlFor={noteId} className="field-label">
              {repair && replaced.length === 0
                ? 'Was wurde gemacht?'
                : discard
                  ? 'Grund (optional)'
                  : 'Notiz (optional)'}
            </label>
            <textarea
              ref={noteRef}
              id={noteId}
              rows={3}
              maxLength={CHECK_NOTE_MAX}
              placeholder={repair ? 'z. B. Nocke getauscht, Ersatzteil-Nr., Funktionsprüfung' : undefined}
              value={note}
              onChange={(event) => {
                setNote(event.target.value)
                setMissingNote(false)
              }}
              disabled={locked}
              aria-required={repair && replaced.length === 0}
              aria-invalid={missingNote ? true : undefined}
              aria-describedby={missingNote ? `${noteId}-note` : undefined}
            />
            {missingNote && (
              <p id={`${noteId}-note`} className="field-note field-error" role="alert">
                {offersParts
                  ? 'Getauschtes Teil wählen oder kurz festhalten, was instand gesetzt wurde'
                  : 'Kurz festhalten, was instand gesetzt wurde'}
              </p>
            )}
          </div>
        )}
        {choice !== null && (
          <div className="photo-pick">
            {photo ? (
              <>
                <PhotoThumb source={{ data: photo }} label={`${photoLabel} ansehen`} onOpen={() => setViewing(true)} />
                <IconButton icon="delete" label="Foto entfernen" onClick={() => setPhoto(null)} disabled={locked} />
              </>
            ) : (
              <label className={`${buttonClass('tonal', 'md')}${photoBusy || locked ? ' is-busy' : ''}`}>
                {photoBusy ? (
                  <span className="btn-spinner" aria-hidden="true" />
                ) : (
                  <Icon name="photo-camera" size={20} />
                )}
                <span className="btn-label">{photoBusy ? 'Foto wird vorbereitet …' : 'Foto hinzufügen'}</span>
                <input
                  className="visually-hidden"
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={readPhoto}
                  disabled={photoBusy || locked}
                />
              </label>
            )}
            {photoError && (
              <p className="field-note field-error" role="alert">
                Das Bild konnte nicht gelesen werden
              </p>
            )}
          </div>
        )}
        {discard && (
          <Notice variant="warning">Wird deaktiviert{grouped ? ' und aus der Gruppe entfernt' : ''}.</Notice>
        )}
        {repair && !material.active && (
          <Notice variant="info">Wird wieder aktiviert. Die bisherige Historie bleibt erhalten.</Notice>
        )}
        {progress && (
          <p className="field-note" role="status">
            {progress}
          </p>
        )}
        {error && <Notice variant="error">{error}</Notice>}
      </form>
      {viewing && photo && <PhotoViewer source={{ data: photo }} label={photoLabel} onClose={() => setViewing(false)} />}
      {asking &&
        result &&
        createPortal(
          <GroupDialog
            result={result}
            scanned={material}
            mates={mates.map((piece) => ({ piece }))}
            groupName={group?.groupName}
            types={types}
            onOnly={() => void save(false)}
            onAll={() => void save(true)}
            onCancel={() => setAsking(false)}
          />,
          document.body,
        )}
    </Modal>
  )
}
