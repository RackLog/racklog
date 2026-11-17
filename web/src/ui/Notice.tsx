import type { ReactNode } from 'react'
import { Icon } from './Icon'
import type { IconName } from './icons'

export type NoticeVariant = 'error' | 'success' | 'info' | 'warning'

export interface NoticeProps {
  variant?: NoticeVariant
  children: ReactNode
}

const icons: Record<NoticeVariant, IconName> = {
  error: 'error',
  success: 'check-circle',
  info: 'info',
  warning: 'warning',
}

/** A message box inside the page. Errors are announced to screen readers. */
export function Notice({ variant = 'info', children }: NoticeProps) {
  return (
    <div className={`notice notice-${variant}`} role={variant === 'error' ? 'alert' : 'status'}>
      <Icon name={icons[variant]} size={20} className="notice-icon" />
      <div className="notice-text">{children}</div>
    </div>
  )
}
