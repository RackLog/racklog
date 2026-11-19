import { lazy, Suspense, useState } from 'react'
import type { MaterialType, MaterialTypeInput } from '../../types'
import { fromCatalog } from './catalogPreset'

// Only admins open these, so they load on demand and keep the main bundle small.
const CatalogPicker = lazy(() => import('./CatalogPicker').then((m) => ({ default: m.CatalogPicker })))
const TypeForm = lazy(() => import('./TypeForm').then((m) => ({ default: m.TypeForm })))

export interface NewTypeFlowProps {
  /** Start in the catalog or with an empty form. */
  start: 'catalog' | 'own'
  onClose: () => void
  /** The type was created; the caller selects it. */
  onCreated: (type: MaterialType) => void
}

/**
 * Creates a material type without leaving the current page: from the
 * public catalog or from scratch, in dialogs on top of whatever is open.
 * Needs the admin role on the server.
 */
export function NewTypeFlow({ start, onClose, onCreated }: NewTypeFlowProps) {
  const [step, setStep] = useState<{ kind: 'catalog' } | { kind: 'form'; preset: MaterialTypeInput | null }>(
    start === 'catalog' ? { kind: 'catalog' } : { kind: 'form', preset: null },
  )
  return (
    <Suspense fallback={null}>
      {step.kind === 'catalog' ? (
        <CatalogPicker
          onClose={onClose}
          onPick={(entry) => setStep({ kind: 'form', preset: fromCatalog(entry) })}
          onOwn={() => setStep({ kind: 'form', preset: null })}
        />
      ) : (
        <TypeForm
          type={null}
          preset={step.preset}
          onClose={onClose}
          onBack={step.preset ? () => setStep({ kind: 'catalog' }) : undefined}
          onSaved={(_name, created) => {
            if (created) onCreated(created)
            else onClose()
          }}
        />
      )}
    </Suspense>
  )
}
