// Kept apart from Button.tsx so non-button elements (a file input's label,
// a router link) can look like a button too.

/**
 * filled: the main action. tonal: important but not the main one. outlined
 * and text: further actions. elevated: stands out on busy surfaces. error:
 * deletes or cannot be undone. The old names stay valid: primary = filled,
 * secondary = tonal, ghost = text, danger = error.
 */
export type ButtonVariant =
  | 'filled'
  | 'tonal'
  | 'outlined'
  | 'text'
  | 'elevated'
  | 'error'
  | 'primary'
  | 'secondary'
  | 'ghost'
  | 'danger'

/** Heights: xs 32, sm 40, md 48, lg 56, xl 72 px. Small ones keep a 48 px touch target. */
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

const aliases: Partial<Record<ButtonVariant, ButtonVariant>> = {
  primary: 'filled',
  secondary: 'tonal',
  ghost: 'text',
  danger: 'error',
}

/** The class names of a button, for elements that must look like one (e.g. a file label). */
export function buttonClass(variant: ButtonVariant = 'filled', size: ButtonSize = 'md'): string {
  return `btn btn-${aliases[variant] ?? variant} btn-${size}`
}

