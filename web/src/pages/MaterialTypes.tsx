import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { deleteMaterialType, listMaterialTypes } from '../api'
import { CategoryIcon } from './gear/CategoryIcon'
import { categoryLabel } from '../format'
import { link } from '../route'
import { useSession } from '../session'
import type { MaterialType, MaterialTypeInput } from '../types'
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Icon,
  IconButton,
  Modal,
  PageHeader,
  Skeleton,
  TextField,
  useSnackbar,
} from '../ui'
import { GearLine, LoadFailed } from './gear/bits'
import { joinParts } from './gear/joinParts'
import { fromCatalog } from './gear/catalogPreset'
import { Fact, ProductFacts } from './gear/DetailParts'
import { shortInterval } from './gear/status'

// Only admins open these, so they load on demand and keep the main bundle small.
const CatalogPicker = lazy(() =>
  import('./gear/CatalogPicker').then((m) => ({ default: m.CatalogPicker })),
)
const TypeForm = lazy(() => import('./gear/TypeForm').then((m) => ({ default: m.TypeForm })))

type Editor =
  | { kind: 'catalog' }
  | { kind: 'new'; preset: MaterialTypeInput | null }
  | { kind: 'edit'; type: MaterialType }
  | { kind: 'show'; type: MaterialType }
  | null

/**
 * The material types of the organization as a plain list: name, interval
 * and product in a row. Opening one shows its product data. Admins add types
 * from the public catalog or by hand, and edit and delete them.
 */
export function MaterialTypes() {
  const { can, path } = useSession()
  const canEdit = can('admin')
  const snackbar = useSnackbar()
  const [types, setTypes] = useState<MaterialType[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [version, setVersion] = useState(0)
  const [query, setQuery] = useState('')

  const [editor, setEditor] = useState<Editor>(null)
  const [deleting, setDeleting] = useState<MaterialType | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    listMaterialTypes()
      .then((list) => {
        if (cancelled) return
        setTypes([...list].sort((a, b) => a.name.localeCompare(b.name, 'de')))
        setLoadFailed(false)
      })
      .catch(() => !cancelled && setLoadFailed(true))
    return () => {
      cancelled = true
    }
  }, [version])

  const reload = () => setVersion((v) => v + 1)

  async function confirmDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await deleteMaterialType(deleting.id)
      snackbar.show(`„${deleting.name}“ gelöscht.`)
      setDeleting(null)
      reload()
    } catch {
      setDeleteError('Nicht gelöscht. Gehört noch Material dazu?')
    } finally {
      setDeleteBusy(false)
    }
  }

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return (types ?? []).filter((t) => {
      const text = `${t.name} ${t.manufacturer} ${t.model} ${t.part_number} ${t.category ? categoryLabel[t.category] : ''}`.toLowerCase()
      return words.every((w) => text.includes(w))
    })
  }, [types, query])

  const createActions = canEdit && (
    <>
      <Button icon="library-add" onClick={() => setEditor({ kind: 'catalog' })}>
        Aus Katalog
      </Button>
      <Button variant="tonal" icon="add" onClick={() => setEditor({ kind: 'new', preset: null })}>
        Eigener Typ
      </Button>
    </>
  )

  return (
    <>
      <PageHeader title="Materialtypen" actions={types && types.length > 0 ? createActions : undefined} />

      {types && types.length > 8 && (
        <TextField
          label="Typen durchsuchen"
          hideLabel
          type="search"
          icon="search"
          placeholder="Name, Hersteller, Kategorie"
          value={query}
          onChange={setQuery}
          className="gear-filters"
        />
      )}

      {loadFailed && !types && <LoadFailed onRetry={reload} />}
      {types === null && !loadFailed && (
        <ul className="gear-lines" aria-busy="true">
          {Array.from({ length: 5 }, (_, i) => (
            <li key={i} className="gear-line">
              <span className="gear-line-main">
                <span className="gear-line-title">
                  <Skeleton width="50%" />
                </span>
                <span className="gear-line-sub">
                  <Skeleton width="70%" />
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {types?.length === 0 && (
        <EmptyState
          icon="category"
          title={canEdit ? 'Noch keine Materialtypen' : 'Noch keine Materialtypen, Admins legen sie an'}
          action={canEdit && <div className="actions gear-center">{createActions}</div>}
        />
      )}
      {types && types.length > 0 && shown.length === 0 && (
        <EmptyState icon="search" title={`Kein Treffer für „${query}“`} />
      )}

      {shown.length > 0 && (
        <ul className="gear-lines" aria-label="Materialtypen">
          {shown.map((type) => (
            <TypeRow
              key={type.id}
              type={type}
              gearHref={link(`${path('/material')}?typ=${type.id}`)}
              onOpen={() => setEditor({ kind: 'show', type })}
              onEdit={canEdit ? () => setEditor({ kind: 'edit', type }) : undefined}
              onDelete={
                canEdit
                  ? () => {
                      setDeleteError(null)
                      setDeleting(type)
                    }
                  : undefined
              }
            />
          ))}
        </ul>
      )}

      {editor?.kind === 'show' && (
        <Modal
          open
          title={editor.type.name}
          onClose={() => setEditor(null)}
          footer={
            <>
              <Button variant="text" icon="inventory" href={link(`${path('/material')}?typ=${editor.type.id}`)}>
                Material
              </Button>
              {canEdit && (
                <Button variant="tonal" icon="edit" onClick={() => setEditor({ kind: 'edit', type: editor.type })}>
                  Bearbeiten
                </Button>
              )}
            </>
          }
        >
          <dl className="gear-facts">
            <ProductFacts type={editor.type} />
            {editor.type.catalog_key && <Fact label="Quelle">Katalog</Fact>}
            {(editor.type.parts?.length ?? 0) > 0 && (
              <Fact label="Ersatzteile" wide>
                {editor.type.parts?.map((p) => (p.lifespan_years ? `${p.name} (${p.lifespan_years} J.)` : p.name)).join(', ')}
              </Fact>
            )}
          </dl>
        </Modal>
      )}

      <Suspense fallback={null}>
      {editor?.kind === 'catalog' && (
        <CatalogPicker
          onClose={() => setEditor(null)}
          onPick={(entry) => setEditor({ kind: 'new', preset: fromCatalog(entry) })}
          onOwn={() => setEditor({ kind: 'new', preset: null })}
        />
      )}

      {(editor?.kind === 'new' || editor?.kind === 'edit') && (
        <TypeForm
          type={editor.kind === 'edit' ? editor.type : null}
          preset={editor.kind === 'new' ? editor.preset : null}
          onClose={() => setEditor(null)}
          onBack={
            editor.kind === 'new' && editor.preset ? () => setEditor({ kind: 'catalog' }) : undefined
          }
          onSaved={(name) => {
            snackbar.show(editor.kind === 'edit' ? `„${name}“ gespeichert.` : `„${name}“ angelegt.`)
            setEditor(null)
            reload()
          }}
        />
      )}

      </Suspense>

      <ConfirmDialog
        open={deleting !== null}
        title="Materialtyp löschen?"
        confirmLabel="Löschen"
        danger
        busy={deleteBusy}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      >
        „{deleting?.name}“ wird endgültig gelöscht.
      </ConfirmDialog>
    </>
  )
}

/** "3 Ersatzteile" for a type that has parts, else nothing. */
function partCount(type: MaterialType): string {
  const count = type.parts?.length ?? 0
  if (count === 0) return ''
  return count === 1 ? '1 Ersatzteil' : `${count} Ersatzteile`
}

interface TypeRowProps {
  type: MaterialType
  gearHref: string
  onOpen: () => void
  onEdit?: () => void
  onDelete?: () => void
}

/** A material type in one row: name, then interval · product; actions trailing. */
function TypeRow({ type, gearHref, onOpen, onEdit, onDelete }: TypeRowProps) {
  const product = [type.manufacturer, type.model].filter(Boolean).join(' ')
  // Catalog types are named after the product; no need to say it twice.
  const productLine = product && product !== type.name ? product : ''
  return (
    <GearLine
      onClick={onOpen}
      mark={
        type.category ? (
          <CategoryIcon category={type.category} size={20} className="gear-mark gear-ink-neutral" />
        ) : (
          <Icon name={type.catalog_key ? 'verified' : 'category'} size={20} className="gear-mark gear-ink-neutral" />
        )
      }
      title={type.name}
      sub={joinParts(
        <span key="i" className="gear-word">
          {shortInterval(type.check_interval_days)}
        </span>,
        productLine,
        type.category && !productLine ? categoryLabel[type.category] : '',
        partCount(type),
      )}
      action={
        <span className="gear-line-buttons">
          <IconButton icon="inventory" label={`Material vom Typ ${type.name}`} href={gearHref} />
          {onEdit && <IconButton icon="edit" label={`${type.name} bearbeiten`} onClick={onEdit} />}
          {onDelete && <IconButton icon="delete" label={`${type.name} löschen`} onClick={onDelete} />}
        </span>
      }
    />
  )
}
