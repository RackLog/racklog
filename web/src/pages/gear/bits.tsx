import type { ReactNode } from 'react'
import { Button, EmptyState, Icon } from '../../ui'
import { stateLook, type GearState, type GearTone } from './status'
import './gear.css'

/** The status icon at the start of a row. Each state has its own icon, so it never relies on color alone. */
export function StateMark({ state }: { state: GearState }) {
  const look = stateLook[state]
  return <Icon name={look.icon} size={20} filled className={`gear-mark gear-ink-${look.tone}`} />
}

/** A status word in the color of its tone, e.g. "Überfällig". */
export function StateWord({ tone, children }: { tone: GearTone; children: ReactNode }) {
  return <span className={`gear-word gear-ink-${tone}`}>{children}</span>
}

export interface GearLineProps {
  /** The icon column, usually a StateMark. */
  mark: ReactNode
  title: ReactNode
  /** One line of details under the title. */
  sub?: ReactNode
  /** Free text under the details, e.g. the note of an inspection. It wraps. */
  note?: ReactNode
  href?: string
  onClick?: () => void
  selected?: boolean
  /**
   * Makes a row with onClick a checkbox, ticked or not, e.g. while picking
   * gear in the list. Absent for an ordinary row.
   */
  checked?: boolean
  /** One trailing control, e.g. an icon button. */
  action?: ReactNode
}

/** The tick box in the icon column of a row that can be ticked. */
export function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span className={checked ? 'gear-check is-checked' : 'gear-check'} aria-hidden="true">
      {checked && <Icon name="check" size={16} />}
    </span>
  )
}

/**
 * One item as a list row, the same shape everywhere: icon, title over one
 * line of details, and a trailing column for an action. Put it in a
 * `<ul className="gear-lines">`.
 */
export function GearLine({ mark, title, sub, note, href, onClick, selected = false, checked, action }: GearLineProps) {
  const body = (
    <>
      <span className="gear-line-mark">{mark}</span>
      <span className="gear-line-title">{title}</span>
      {sub && <span className="gear-line-sub">{sub}</span>}
      {note && <span className="gear-line-note">{note}</span>}
    </>
  )
  return (
    <li className={['gear-line', selected && 'is-selected', checked && 'is-checked'].filter(Boolean).join(' ')}>
      {href ? (
        <a className="gear-line-main is-link" href={href} aria-current={selected ? 'page' : undefined}>
          {body}
        </a>
      ) : onClick ? (
        <button
          type="button"
          className="gear-line-main is-link"
          onClick={onClick}
          role={checked !== undefined ? 'checkbox' : undefined}
          aria-checked={checked}
        >
          {body}
        </button>
      ) : (
        <span className="gear-line-main">{body}</span>
      )}
      {action && <span className="gear-line-action">{action}</span>}
    </li>
  )
}

export interface LoadFailedProps {
  title?: string
  onRetry: () => void
}

/** A failed load with a way to try again. */
export function LoadFailed({ title = 'Laden fehlgeschlagen', onRetry }: LoadFailedProps) {
  return (
    <EmptyState
      icon="error"
      title={title}
      action={
        <Button variant="tonal" icon="refresh" onClick={onRetry}>
          Erneut versuchen
        </Button>
      }
    />
  )
}

/** A link to another site, opened in a new tab. */
export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="gear-external" href={href} target="_blank" rel="noopener noreferrer">
      <span>{children}</span>
      <Icon name="open-in-new" size={18} />
    </a>
  )
}
