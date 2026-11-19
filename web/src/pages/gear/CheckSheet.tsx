import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { signal } from '../../feedback'
import { checkResultLabel, materialName as nameOf, today } from '../../format'
import { useMaterialTypes } from '../../hooks'
import { useSession } from '../../session'
import type { CheckResult, MaterialDetail } from '../../types'
import { Button, Icon, Modal, Notice, Skeleton, TextField, type IconName } from '../../ui'
import { loadGroupMates, recordChecks, targetOf } from './groupCheck'
import { complete, describeOutcome, recorded, type GroupMate, type RecordOutcome, type RecordTarget } from './groupText'
import { GroupDialog } from './GroupDialog'
import { pieces } from './util'

interface Choice {
  value: CheckResult
  icon: IconName
}

const choices: Choice[] = [
  { value: 'Passed', icon: 'check-circle' },
  { value: 'Discarded', icon: 'cancel' },
]

/** What was recorded, for the page that opened the sheet. */
export interface CheckSaved {
  result: CheckResult
  outcome: RecordOutcome
  /** Whether the whole group was inspected. */
  group: boolean
}

export interface CheckSheetProps {
  /** The gear being inspected, with its linked gear if known. */
  material: MaterialDetail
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
 */
export function CheckSheet({ material, onClose, onSaved, onPartlySaved }: CheckSheetProps) {
  const { me, organization } = useSession()
  const types = useMaterialTypes()
  const formId = useId()
  const resultLabel = useId()
  const name = nameOf(material)
  const [result, setResult] = useState<CheckResult | null>(null)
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

  const mates = group?.mates ?? []
  const asksScope = mates.length > 0

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!result) {
      setMissingChoice(true)
      choiceRefs.current[0]?.focus()
      return
    }
    if (group === undefined) return
    if (partial) {
      void save(true)
      return
    }
    if (asksScope) {
      setAsking(true)
      return
    }
    void save(false)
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
        onProgress: wholeGroup
          ? (done, all) => setProgress(`Speichere ${Math.min(done + 1, all)} von ${all} …`)
          : undefined,
      })
      const total = partial ? merge(partial.outcome, outcome) : outcome
      if (complete(outcome)) {
        onSaved({ result, outcome: total, group: wholeGroup })
        return
      }
      signal(recorded(total) > 0 ? 'warning' : 'error')
      if (!wholeGroup) {
        setError('Nicht gespeichert. Noch einmal versuchen.')
      } else {
        setPartial({ outcome: total, retry: outcome.failed.map(({ id, name: n, tag }) => ({ id, name: n, tag })) })
        setError(describeOutcome(total, result))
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
  const saveLabel = partial
    ? `${pieces(partial.retry.length)} erneut speichern`
    : !result
      ? 'Speichern'
      : `${checkResultLabel[result]} speichern`

  return (
    <Modal
      open
      title="Prüfung erfassen"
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
            icon={partial ? 'refresh' : discard ? 'cancel' : 'check'}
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
          <div className="gear-choices" role="radiogroup" aria-labelledby={resultLabel} aria-required="true">
            {choices.map((choice, index) => {
              const selected = result === choice.value
              return (
                <button
                  key={choice.value}
                  ref={(element) => {
                    choiceRefs.current[index] = element
                  }}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={locked}
                  tabIndex={selected || (result === null && index === 0) ? 0 : -1}
                  className={`gear-choice gear-choice-${choice.value === 'Passed' ? 'pass' : 'discard'}${selected ? ' is-selected' : ''}`}
                  onClick={() => {
                    setResult(choice.value)
                    setMissingChoice(false)
                  }}
                  onKeyDown={(event) =>
                    onRadioKey(event, index, choices.map((c) => c.value), choiceRefs.current, (value) => {
                      setResult(value)
                      setMissingChoice(false)
                    })
                  }
                >
                  <span className="gear-choice-icon" aria-hidden="true">
                    <Icon name={selected ? 'check' : choice.icon} size={28} />
                  </span>
                  <span className="gear-choice-label">{checkResultLabel[choice.value]}</span>
                </button>
              )
            })}
          </div>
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
        {discard && (
          <Notice variant="warning">Wird deaktiviert{grouped ? ' und aus der Gruppe entfernt' : ''}.</Notice>
        )}
        {progress && (
          <p className="field-note" role="status">
            {progress}
          </p>
        )}
        {error && <Notice variant="error">{error}</Notice>}
      </form>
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
