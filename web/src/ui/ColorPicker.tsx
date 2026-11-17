import { useId, type KeyboardEvent } from 'react'
import { DEFAULT_SEED, isSeed } from './colorScheme'
import { COLOR_PRESETS } from './colorPresets'
import { Icon } from './Icon'
import './colorPicker.css'

export interface ColorPickerProps {
  /** Accessible name of the group, e.g. "Farbe der Organisation". */
  label: string
  /** "#rrggbb", or "" for the default color. */
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}

/** Black or white, whichever reads better on `hex`. */
function inkOn(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return luminance > 0.4 ? '#1b1b1f' : '#ffffff'
}

/**
 * A row of seed colors for a theme: "Standard" (the RackLog teal, stored as
 * ""), presets, and a custom color from the system color dialog. Arrow keys
 * move between the swatches like in any radio group.
 */
export function ColorPicker({ label, value, onChange, disabled = false }: ColorPickerProps) {
  const id = useId()
  const current = isSeed(value) ? value.toLowerCase() : ''
  const isPreset = current === '' || COLOR_PRESETS.some((p) => p.value === current)
  const custom = isPreset ? null : current

  const options = [{ value: '', name: 'Standard' }, ...COLOR_PRESETS]

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0
    if (!step) return
    event.preventDefault()
    const index = options.findIndex((o) => o.value === current)
    const next = options[(Math.max(index, 0) + step + options.length) % options.length]
    onChange(next.value)
    event.currentTarget
      .querySelector<HTMLButtonElement>(`[data-seed="${next.value || 'default'}"]`)
      ?.focus()
  }

  return (
    <div className="color-picker">
      <div
        className="color-picker-swatches"
        role="radiogroup"
        aria-label={label}
        onKeyDown={onKeyDown}
      >
        {options.map((option) => {
          const selected = option.value === current
          const shown = option.value || DEFAULT_SEED
          return (
            <button
              key={option.value || 'default'}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={option.name}
              title={option.name}
              data-seed={option.value || 'default'}
              className={selected ? 'color-swatch is-selected' : 'color-swatch'}
              style={{ background: shown, color: inkOn(shown) }}
              // Only the selected swatch is in the tab order; arrows move inside.
              tabIndex={selected || (custom !== null && option.value === '') ? 0 : -1}
              disabled={disabled}
              onClick={() => onChange(option.value)}
            >
              {selected ? (
                <Icon name="check" size={22} />
              ) : (
                option.value === '' && <span className="color-swatch-letter">A</span>
              )}
            </button>
          )
        })}
      </div>
      <label
        className={custom ? 'color-custom is-selected' : 'color-custom'}
        htmlFor={`${id}-custom`}
      >
        <span
          className="color-custom-swatch"
          style={custom ? { background: custom, color: inkOn(custom) } : undefined}
          aria-hidden="true"
        >
          <Icon name={custom ? 'check' : 'palette'} size={20} />
        </span>
        <span className="color-custom-text">
          <span>Eigene Farbe</span>
          <span className="color-custom-value">{custom ?? 'Farbe frei wählen'}</span>
        </span>
        <input
          id={`${id}-custom`}
          className="color-custom-input"
          type="color"
          value={custom ?? (current || DEFAULT_SEED)}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value.toLowerCase())}
        />
      </label>
    </div>
  )
}
