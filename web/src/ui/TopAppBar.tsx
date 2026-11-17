import { useEffect, useState, type ReactNode } from 'react'

export interface TopAppBarProps {
  /** Title text or custom content such as an organization switcher. */
  title?: ReactNode
  /** Usually a navigation icon button. */
  leading?: ReactNode
  /** Action icon buttons, avatar. */
  trailing?: ReactNode
  /** small: one row. large: an extra row with a big, emphasized title. */
  variant?: 'small' | 'large'
  className?: string
}

/**
 * The bar at the top of a screen. It sticks to the top and switches to a
 * darker tonal surface once the page is scrolled, instead of a shadow.
 */
export function TopAppBar({ title, leading, trailing, variant = 'small', className }: TopAppBarProps) {
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 4)
    update()
    window.addEventListener('scroll', update, { passive: true })
    return () => window.removeEventListener('scroll', update)
  }, [])

  const classes = ['top-app-bar', `top-app-bar-${variant}`, scrolled ? 'is-scrolled' : '', className]
    .filter(Boolean)
    .join(' ')

  return (
    <header className={classes}>
      <div className="top-app-bar-row">
        {leading && <div className="top-app-bar-leading">{leading}</div>}
        {variant === 'small' && <div className="top-app-bar-title">{title}</div>}
        {variant === 'large' && <div className="top-app-bar-spacer" />}
        {trailing && <div className="top-app-bar-trailing">{trailing}</div>}
      </div>
      {variant === 'large' && <div className="top-app-bar-large-title">{title}</div>}
    </header>
  )
}
