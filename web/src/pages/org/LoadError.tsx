import { Button, Notice } from '../../ui'

/** An inline error for data that could not be loaded, with a retry. */
export function LoadError({ children, onRetry }: { children: string; onRetry: () => void }) {
  return (
    <Notice variant="error">
      <span className="load-error">
        <span>{children}</span>
        <Button variant="text" size="sm" icon="refresh" onClick={onRetry}>
          Erneut versuchen
        </Button>
      </span>
    </Notice>
  )
}
