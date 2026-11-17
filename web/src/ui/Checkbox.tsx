import type { InputHTMLAttributes } from 'react'

export interface CheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'checked' | 'onChange'> {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}

export function Checkbox({ label, checked, onChange, ...rest }: CheckboxProps) {
  return (
    <label className="checkbox">
      <span className="checkbox-box">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          {...rest}
        />
        <svg className="checkbox-mark" viewBox="0 0 18 18" aria-hidden="true">
          <path d="M4 9.5l3.2 3.2L14 5.8" />
        </svg>
      </span>
      <span>{label}</span>
    </label>
  )
}
