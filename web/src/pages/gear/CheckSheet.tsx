import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { addCheck } from '../../api'
import { checkResultLabel, today } from '../../format'
import { useSession } from '../../session'
import type { CheckResult } from '../../types'
import { Button, Icon, Modal, Notice, TextField, type IconName } from '../../ui'

interface Choice {
  value: CheckResult
  icon: IconName
  hint: string
}

const choices: Choice[] = [
  { value: 'Passed', icon: 'check-circle', hint: 'Bleibt im Einsatz' },
  { value: 'Discarded', icon: 'cancel', hint: 'Wird außer Betrieb genommen' },
]

export interface CheckSheetProps {
  materialId: number
  /** Shown in the title so the inspector sees what they are signing off. */
  materialName: string
  /** Whether the gear belongs to a group; discarding takes it out. */
  grouped: boolean
  onClose: () => void
  /** `queued`: kept on the device because the server could not be reached. */
  onSaved: (result: CheckResult, queued: boolean) => void
}

/**
 * Records an inspection. On phones it is a bottom sheet whose two large
 * choices and save button sit within thumb reach. Nothing is preselected, so
 * a passed inspection is never recorded by accident.
 */
export function CheckSheet({ materialId, materialName, grouped, onClose, onSaved }: CheckSheetProps) {
  const { me } = useSession()
  const formId = useId()
  const groupLabel = useId()
  const [result, setResult] = useState<CheckResult | null>(null)
  const [date, setDate] = useState(today())
  const [editDate, setEditDate] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [missingChoice, setMissingChoice] = useState(false)
  const choiceRefs = useRef<(HTMLButtonElement | null)[]>([])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!result) {
      setMissingChoice(true)
      choiceRefs.current[0]?.focus()
      return
    }
    setBusy(true)
    setError(null)
    try {
      // Today is left out so the inspection carries the current time.
      const { queued } = await addCheck(
        materialId,
        { result, date: date === today() ? undefined : date },
        { materialName, inspector: { id: me.user.id, name: me.user.name } },
      )
      onSaved(result, queued)
    } catch {
      setError('Die Prüfung konnte nicht gespeichert werden. Versuch es noch einmal.')
      setBusy(false)
    }
  }

  function onChoiceKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0
    if (!step) return
    event.preventDefault()
    const next = (index + step + choices.length) % choices.length
    setResult(choices[next].value)
    choiceRefs.current[next]?.focus()
  }

  const discard = result === 'Discarded'

  return (
    <Modal
      open
      title="Prüfung erfassen"
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button
            type="submit"
            form={formId}
            size="lg"
            variant={discard ? 'error' : 'filled'}
            icon={discard ? 'cancel' : 'check'}
            busy={busy}
          >
            {result ? `${checkResultLabel[result]} speichern` : 'Speichern'}
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit}>
        <div className="stack gear-sheet-group">
          <span id={groupLabel} className="gear-sheet-subject">
            Ergebnis für „{materialName}“
          </span>
          <div className="gear-choices" role="radiogroup" aria-labelledby={groupLabel} aria-required="true">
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
                  tabIndex={selected || (result === null && index === 0) ? 0 : -1}
                  className={`gear-choice gear-choice-${choice.value === 'Passed' ? 'pass' : 'discard'}${selected ? ' is-selected' : ''}`}
                  onClick={() => {
                    setResult(choice.value)
                    setMissingChoice(false)
                  }}
                  onKeyDown={(event) => onChoiceKey(event, index)}
                >
                  <span className="gear-choice-icon" aria-hidden="true">
                    <Icon name={selected ? 'check' : choice.icon} size={32} />
                  </span>
                  <span className="gear-choice-label">{checkResultLabel[choice.value]}</span>
                  <span className="gear-choice-hint">{choice.hint}</span>
                </button>
              )
            })}
          </div>
          {missingChoice && (
            <p className="field-note field-error" role="alert">
              Wähle, ob das Teil bestanden hat oder ausgesondert wird.
            </p>
          )}
        </div>
        {editDate ? (
          <TextField
            label="Prüfdatum"
            type="date"
            max={today()}
            value={date}
            onChange={setDate}
            autoFocus
            required
          />
        ) : (
          // Usually it is today. A collapsed row keeps the keyboard and the
          // date picker closed when the sheet opens.
          <div className="gear-sheet-date">
            <Icon name="event" size={20} />
            <span>
              Prüfdatum: <strong>heute, {date.split('-').reverse().join('.')}</strong>
            </span>
            <Button variant="text" size="sm" onClick={() => setEditDate(true)}>
              Ändern
            </Button>
          </div>
        )}
        {discard && (
          <Notice variant="warning">
            Ausgesondertes Material wird deaktiviert
            {grouped ? ' und aus seiner Gruppe entfernt' : ''}. Es taucht danach nicht mehr bei den
            fälligen Prüfungen auf.
          </Notice>
        )}
        {error && <Notice variant="error">{error}</Notice>}
      </form>
    </Modal>
  )
}
