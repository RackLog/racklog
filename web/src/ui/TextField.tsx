import { useId, type InputHTMLAttributes, type Ref } from 'react'
import { Icon } from './Icon'
import type { IconName } from './icons'

export interface TextFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  label: string
  value: string
  onChange: (value: string) => void
  /** Help text below the field. */
  hint?: string
  /** Error text below the field. Marks the field as invalid. */
  error?: string
  /** Icon inside the field, before the text (e.g. "search"). */
  icon?: IconName
  /** Hides the label visually. It stays available to screen readers. */
  hideLabel?: boolean
  /** The input element, e.g. to move the focus back to it. */
  ref?: Ref<HTMLInputElement>
}

export function TextField({
  label,
  value,
  onChange,
  hint,
  error,
  icon,
  hideLabel = false,
  id,
  className,
  ref,
  ...rest
}: TextFieldProps) {
  const generatedId = useId()
  const fieldId = id ?? generatedId
  const noteId = `${fieldId}-note`
  const note = error ?? hint

  return (
    <div className={['field', className].filter(Boolean).join(' ')}>
      <label htmlFor={fieldId} className={hideLabel ? 'visually-hidden' : 'field-label'}>
        {label}
      </label>
      <div className={icon ? 'field-control has-icon' : 'field-control'}>
        {icon && <Icon name={icon} size={20} className="field-icon" />}
        <input
          ref={ref}
          id={fieldId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={note ? noteId : undefined}
          {...rest}
        />
      </div>
      {note && (
        <p id={noteId} className={error ? 'field-note field-error' : 'field-note'}>
          {note}
        </p>
      )}
    </div>
  )
}
