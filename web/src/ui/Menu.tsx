import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'
import type { IconName } from './icons'

export interface MenuItem {
  /** Stable key; defaults to the position. */
  key?: string
  label: ReactNode
  /** Second line, e.g. a role or an email address. */
  supporting?: ReactNode
  icon?: IconName
  /** Custom leading content such as an Avatar. Wins over `icon`. */
  leading?: ReactNode
  trailing?: ReactNode
  /** Makes the item a link. */
  href?: string
  onSelect?: () => void
  /** Marks the current choice with a check. */
  selected?: boolean
  danger?: boolean
  disabled?: boolean
}

/** An item, a divider line, or a small heading between groups. */
export type MenuEntry = MenuItem | 'divider' | { heading: string }

export interface MenuTriggerProps {
  ref: (element: HTMLButtonElement | null) => void
  onClick: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  'aria-haspopup': 'menu'
  'aria-expanded': boolean
  'aria-controls': string | undefined
}

export interface MenuProps {
  /** Accessible name of the menu, e.g. "Organisation wechseln". */
  label: string
  /** Renders the button that opens the menu; spread the props onto it. */
  trigger: (props: MenuTriggerProps) => ReactNode
  items: MenuEntry[]
  /** Non-interactive content above the items, e.g. who is signed in. */
  header?: ReactNode
  /** Which edge of the trigger the menu lines up with. */
  align?: 'start' | 'end'
}

const isItem = (entry: MenuEntry): entry is MenuItem =>
  entry !== 'divider' && !('heading' in entry)

/**
 * A popup menu anchored to its trigger. Arrow keys, Home and End move between
 * items, Enter or Space selects, Escape closes and returns the focus.
 */
export function Menu({ label, trigger, items, header, align = 'start' }: MenuProps) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [style, setStyle] = useState<CSSProperties>({})
  const [above, setAbove] = useState(false)
  // State rather than a ref: the trigger element is handed out during render.
  const [triggerElement, setTriggerElement] = useState<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const close = useCallback(
    (refocus: boolean) => {
      setOpen(false)
      if (refocus) triggerElement?.focus()
    },
    [triggerElement],
  )

  const place = useCallback(() => {
    const anchor = triggerElement?.getBoundingClientRect()
    const menu = menuRef.current
    if (!anchor || !menu) return
    const margin = 8
    // The CSS sizes the menu to its content (within limits); only place it here.
    const width = menu.offsetWidth
    const below = window.innerHeight - anchor.bottom - margin
    const over = anchor.top - margin
    const height = menu.scrollHeight
    const flip = height > below && over > below
    let left = align === 'end' ? anchor.right - width : anchor.left
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin))
    setAbove(flip)
    setStyle({
      left,
      maxHeight: Math.max(flip ? over : below, 120) - 4,
      ...(flip
        ? { bottom: window.innerHeight - anchor.top + 4 }
        : { top: anchor.bottom + 4 }),
    })
  }, [align, triggerElement])

  useLayoutEffect(() => {
    if (!open) return
    place()
    const items = menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')
    const selected = menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')
    ;(selected ?? items?.[0])?.focus({ preventScroll: true })
  }, [open, place])

  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      const target = event.target as Node
      if (menuRef.current?.contains(target) || triggerElement?.contains(target)) return
      close(false)
    }
    const reposition = () => place()
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, close, place, triggerElement])

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const all = [
      ...(menuRef.current?.querySelectorAll<HTMLElement>(
        '[role^="menuitem"]:not([aria-disabled="true"])',
      ) ?? []),
    ]
    const index = all.indexOf(document.activeElement as HTMLElement)
    let next: number | null = null
    if (event.key === 'ArrowDown') next = (index + 1) % all.length
    else if (event.key === 'ArrowUp') next = (index - 1 + all.length) % all.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = all.length - 1
    else if (event.key === 'Escape') {
      event.preventDefault()
      close(true)
      return
    } else if (event.key === 'Tab') {
      close(false)
      return
    }
    if (next !== null) {
      event.preventDefault()
      all[next]?.focus()
    }
  }

  function select(item: MenuItem) {
    if (item.disabled) return
    close(true)
    item.onSelect?.()
  }

  const triggerProps: MenuTriggerProps = {
    ref: setTriggerElement,
    onClick: () => setOpen((value) => !value),
    onKeyDown: (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        setOpen(true)
      }
    },
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    'aria-controls': open ? id : undefined,
  }

  return (
    <>
      {trigger(triggerProps)}
      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={id}
            role="menu"
            aria-label={label}
            className={above ? 'menu menu-above' : 'menu'}
            style={style}
            onKeyDown={onMenuKeyDown}
          >
            {header && <div className="menu-header">{header}</div>}
            {items.map((entry, index) => {
              if (entry === 'divider') return <hr key={`d${index}`} className="menu-divider" />
              if (!isItem(entry)) {
                return (
                  <div key={`h${index}`} className="menu-heading" role="presentation">
                    {entry.heading}
                  </div>
                )
              }
              const checkable = entry.selected !== undefined
              const props = {
                role: checkable ? 'menuitemradio' : 'menuitem',
                'aria-checked': checkable ? entry.selected : undefined,
                'aria-disabled': entry.disabled || undefined,
                tabIndex: -1,
                className: entry.danger ? 'menu-item is-danger' : 'menu-item',
              }
              const content = (
                <>
                  {entry.leading ?? (entry.icon && <Icon name={entry.icon} />)}
                  <span className="menu-item-text">
                    <span className="menu-item-label">{entry.label}</span>
                    {entry.supporting && (
                      <span className="menu-item-supporting">{entry.supporting}</span>
                    )}
                  </span>
                  {entry.trailing}
                  {entry.selected && <Icon name="check" className="menu-item-check" />}
                </>
              )
              const key = entry.key ?? `i${index}`
              return entry.href !== undefined && !entry.disabled ? (
                <a
                  key={key}
                  href={entry.href}
                  {...props}
                  onClick={() => select(entry)}
                  onKeyDown={(event) => {
                    if (event.key === ' ') {
                      event.preventDefault()
                      event.currentTarget.click()
                    }
                  }}
                >
                  {content}
                </a>
              ) : (
                <button key={key} type="button" {...props} onClick={() => select(entry)}>
                  {content}
                </button>
              )
            })}
          </div>,
          document.body,
        )}
    </>
  )
}
