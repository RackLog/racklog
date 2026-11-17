import { lazy, Suspense } from 'react'
import { LoadingIndicator } from '../ui'

// Loaded on demand: rarely opened, and it keeps the main bundle small.
const Page = lazy(() => import('./gear/ImportPage').then((m) => ({ default: m.Import })))

export function Import() {
  return (
    <Suspense
      fallback={
        <div className="page-loading">
          <LoadingIndicator />
        </div>
      }
    >
      <Page />
    </Suspense>
  )
}
