// The spare parts of a material type in the type form: one line per part,
// with buttons to move and remove it. Enter in a part adds the next one.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Button, Icon, IconButton, TextField } from '../../ui'
import { MAX_PARTS, newRow, type PartRow } from './TypePartsRows'
import './typeParts.css'

export interface TypePartsProps {
  rows: PartRow[]
  onChange: (rows: PartRow[]) => void
  /** Problems by key, shown below the lines they belong to. */
  problems: Map<number, string>
  /** Counts up with every save that the problems stopped: opens the list and focuses the first one. */
  attempt: number
  /** Whether the type exists already, i.e. parts may be in its history. */
  editing: boolean
  disabled?: boolean
}

/** The spare parts section of the type form. */
export function TypeParts({ rows, onChange, problems, attempt, editing, disabled }: TypePartsProps) {
  const [open, setOpen] = useState(rows.length > 0)
  const [hadParts] = useState(() => rows.some((r) => r.id !== undefined))
  const inputs = useRef(new Map<number, HTMLInputElement>())
  // The line to focus once it is rendered, e.g. one just added. A new object
  // each time, so the same line can be asked for twice.
  const [focus, setFocus] = useState<{ key: number } | null>(null)
  const focusOn = (key: number) => setFocus({ key })

  useEffect(() => {
    if (focus) inputs.current.get(focus.key)?.focus()
  }, [focus])

  // A save that was stopped shows the list and the first problem.
  const [seenAttempt, setSeenAttempt] = useState(attempt)
  if (attempt !== seenAttempt) {
    setSeenAttempt(attempt)
    const first = rows.find((r) => problems.has(r.key))
    if (first) {
      setOpen(true)
      focusOn(first.key)
    }
  }

  const full = rows.length >= MAX_PARTS

  function add(at = rows.length) {
    if (full) return
    const row = newRow()
    onChange([...rows.slice(0, at), row, ...rows.slice(at)])
    focusOn(row.key)
  }

  const rename = (key: number, name: string) => onChange(rows.map((r) => (r.key === key ? { ...r, name } : r)))

  function move(index: number, by: -1 | 1) {
    const next = [...rows]
    ;[next[index], next[index + by]] = [next[index + by], next[index]]
    onChange(next)
  }

  function remove(index: number) {
    onChange(rows.filter((_, i) => i !== index))
    // Keep the keyboard in the list: on the line that moved up, else the one before.
    const neighbour = rows[index + 1] ?? rows[index - 1]
    if (neighbour) focusOn(neighbour.key)
  }

  // Enter would send the whole form; in a part it goes on to the next one.
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>, index: number) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    const next = rows[index + 1]
    if (next && next.name.trim() === '') focusOn(next.key)
    else if (rows[index].name.trim() !== '') add(index + 1)
  }

  const count = rows.filter((r) => r.name.trim() !== '').length

  return (
    <details className="disclosure" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span>{count > 0 ? `Ersatzteile (${count})` : 'Ersatzteile'}</span>
        <Icon name="expand-more" className="disclosure-chevron" />
      </summary>
      <div className="stack type-parts">
        {rows.length === 0 ? (
          <p className="type-parts-note">
            Teile, die sich tauschen lassen. Bei einer Instandsetzung wählst du dann aus, welche getauscht wurden.
          </p>
        ) : (
          <ol className="type-parts-list">
            {rows.map((row, index) => {
              const label = `Ersatzteil ${index + 1}`
              const named = row.name.trim() || label
              return (
                <li key={row.key} className="type-parts-row">
                  <TextField
                    ref={(el) => {
                      if (el) inputs.current.set(row.key, el)
                      else inputs.current.delete(row.key)
                    }}
                    label={label}
                    hideLabel
                    placeholder="Name des Teils"
                    value={row.name}
                    onChange={(name) => rename(row.key, name)}
                    onKeyDown={(e) => onKeyDown(e, index)}
                    enterKeyHint="next"
                    autoCapitalize="sentences"
                    maxLength={100}
                    error={problems.get(row.key)}
                    disabled={disabled}
                    className="type-parts-field"
                  />
                  <span className="type-parts-buttons">
                    <IconButton
                      icon="expand-less"
                      label={`${named} nach oben`}
                      onClick={() => move(index, -1)}
                      disabled={disabled || index === 0}
                    />
                    <IconButton
                      icon="expand-more"
                      label={`${named} nach unten`}
                      onClick={() => move(index, 1)}
                      disabled={disabled || index === rows.length - 1}
                    />
                    <IconButton
                      icon="delete"
                      label={`${named} entfernen`}
                      onClick={() => remove(index)}
                      disabled={disabled}
                    />
                  </span>
                </li>
              )
            })}
          </ol>
        )}
        <div>
          <Button variant="tonal" icon="add" onClick={() => add()} disabled={disabled || full}>
            Ersatzteil hinzufügen
          </Button>
        </div>
        {full && <p className="type-parts-note">Mehr als {MAX_PARTS} Ersatzteile gehen nicht.</p>}
        {editing && hadParts && (
          <p className="type-parts-note">Entfernte Teile bleiben in früheren Prüfungen erhalten.</p>
        )}
      </div>
    </details>
  )
}
