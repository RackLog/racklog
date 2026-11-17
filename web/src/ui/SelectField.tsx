import { useId, type SelectHTMLAttributes } from 'react'
import { Icon } from './Icon'

export interface SelectOption<T extends string | number> {
  value: T
  label: string
}

export interface SelectFieldProps<T extends string | number>
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'> {
  label: string
  options: SelectOption<T>[]
  /** null means nothing is selected yet. */
  value: T | null
  onChange: (value: T) => void
  /** Shown while nothing is selected, e.g. "Bitte wählen". */
  placeholder?: string
  /** Hides the label visually. It stays available to screen readers. */
  hideLabel?: boolean
  error?: string
}

export function SelectField<T extends string | number>({
  label,
  options,
  value,
  onChange,
  placeholder,
  hideLabel = false,
  error,
  id,
  ...rest
}: SelectFieldProps<T>) {
  const generatedId = useId()
  const fieldId = id ?? generatedId
  const noteId = `${fieldId}-note`

  function change(raw: string) {
    // <select> only knows strings, so map back to the typed option value.
    const option = options.find((o) => String(o.value) === raw)
    if (option) onChange(option.value)
  }

  return (
    <div className="field">
      <label htmlFor={fieldId} className={hideLabel ? 'visually-hidden' : 'field-label'}>
        {label}
      </label>
      <div className="field-control is-select">
      <select
        id={fieldId}
        value={value === null ? '' : String(value)}
        onChange={(e) => change(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? noteId : undefined}
        {...rest}
      >
        {(placeholder !== undefined || value === null) && (
          <option value="" disabled>
            {placeholder ?? ''}
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
        <Icon name="expand-more" size={20} className="field-chevron" />
      </div>
      {error && (
        <p id={noteId} className="field-note field-error">
          {error}
        </p>
      )}
    </div>
  )
}
