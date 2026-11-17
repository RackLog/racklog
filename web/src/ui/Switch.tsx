import { useId } from 'react'
import { Icon } from './Icon'

export interface SwitchProps {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  /** Second line below the label. */
  hint?: string
  disabled?: boolean
}

/** On/off setting that takes effect at once. */
export function Switch({ label, checked, onChange, hint, disabled }: SwitchProps) {
  const id = useId()
  return (
    <div className={disabled ? 'switch-row is-disabled' : 'switch-row'}>
      <label htmlFor={id} className="switch-text">
        <span>{label}</span>
        {hint && <span className="switch-hint">{hint}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        className="switch"
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="switch-handle">
          <Icon name={checked ? 'check' : 'close'} size={16} />
        </span>
      </button>
    </div>
  )
}
