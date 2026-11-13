import type { ReactNode } from 'react'

export type NoticeVariant = 'error' | 'success' | 'info'

export interface NoticeProps {
  variant?: NoticeVariant
  children: ReactNode
}

/** A message box inside the page. Errors are announced to screen readers. */
export function Notice({ variant = 'info', children }: NoticeProps) {
  return (
    <p className={`notice notice-${variant}`} role={variant === 'error' ? 'alert' : 'status'}>
      {children}
    </p>
  )
}
