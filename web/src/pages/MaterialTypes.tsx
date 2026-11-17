import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { deleteMaterialType, listMaterialTypes } from '../api'
import { categoryLabel, gearMaterialLabel } from '../format'
import { link } from '../route'
import { useSession } from '../session'
import type { CatalogEntry, MaterialType, MaterialTypeInput } from '../types'
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Icon,
  IconButton,
  PageHeader,
  Skeleton,
  TextField,
  useSnackbar,
} from '../ui'
import { ExternalLink, LoadFailed } from './gear/bits'
import { intervalLabel } from './gear/status'
import { splitStandards } from './gear/util'

// Only admins open these, so they load on demand and keep the main bundle small.
const CatalogPicker = lazy(() =>
  import('./gear/CatalogPicker').then((m) => ({ default: m.CatalogPicker })),
)
const TypeForm = lazy(() => import('./gear/TypeForm').then((m) => ({ default: m.TypeForm })))

/** What a type is created from: nothing, or the data of a catalog entry. */
function fromCatalog(entry: CatalogEntry): MaterialTypeInput {
  return {
    name: `${entry.manufacturer} ${entry.model}`.slice(0, 100),
    check_interval_days: entry.check_interval_months
      ? Math.round((entry.check_interval_months * 365) / 12)
      : undefined,
    manufacturer: entry.manufacturer,
    model: entry.model,
    part_number: entry.part_number,
    category: entry.category,
    standards: entry.standards.join(', '),
    material: entry.material,
    lifespan_years: entry.lifespan_years ?? undefined,
    weight_g: entry.weight_g ?? undefined,
    strength_kn: entry.strength_kn ?? undefined,
    max_load_kg: entry.max_load_kg ?? undefined,
    manual_url: entry.manual_url,
    product_url: entry.product_url,
    catalog_key: entry.key,
  }
}

type Editor =
  | { kind: 'catalog' }
  | { kind: 'new'; preset: MaterialTypeInput | null }
  | { kind: 'edit'; type: MaterialType }
  | null

/**
 * The material types of the organization with their product data. Admins
 * add them from the public catalog or by hand, and edit and delete them.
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
      setDeleteError(
        'Der Materialtyp konnte nicht gelöscht werden. Vermutlich gehört noch Material zu ihm. Ordne es zuerst einem anderen Typ zu.',
      )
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
      <PageHeader
        title="Materialtypen"
        subtitle="Welche Arten von Material es gibt, wie oft sie geprüft werden und was der Hersteller dazu sagt."
        actions={types && types.length > 0 ? createActions : undefined}
      />

      {types && types.length > 8 && (
        <TextField
          label="Typen durchsuchen"
          hideLabel
          type="search"
          icon="search"
          placeholder="Name, Hersteller oder Kategorie"
          value={query}
          onChange={setQuery}
          className="gear-filters"
        />
      )}

      {loadFailed && !types && (
        <LoadFailed onRetry={reload}>Die Materialtypen konnten nicht geladen werden.</LoadFailed>
      )}
      {types === null && !loadFailed && (
        <div className="type-grid" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} shape="rect" height={150} />
          ))}
        </div>
      )}
      {types?.length === 0 && (
        <EmptyState
          icon="category"
          title="Noch keine Materialtypen"
          action={canEdit && <div className="actions gear-center">{createActions}</div>}
        >
          <p>
            Ein Materialtyp beschreibt eine Art von Material, zum Beispiel einen bestimmten Gurt, und
            legt fest, wie oft er geprüft wird.
          </p>
          {canEdit ? (
            <p>Am schnellsten geht es mit einem Produkt aus dem Katalog.</p>
          ) : (
            <p>Materialtypen legen Admins an.</p>
          )}
        </EmptyState>
      )}
      {types && types.length > 0 && shown.length === 0 && (
        <EmptyState icon="search" title="Kein Treffer">
          <p>Kein Materialtyp passt zu „{query}“.</p>
        </EmptyState>
      )}

      {shown.length > 0 && (
        <ul className="type-grid" aria-label="Materialtypen">
          {shown.map((type) => (
            <TypeCard
              key={type.id}
              type={type}
              gearHref={link(`${path('/material')}?typ=${type.id}`)}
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
        „{deleting?.name}“ wird endgültig gelöscht. Das geht nur, solange kein Material zu diesem Typ
        gehört.
      </ConfirmDialog>
    </>
  )
}

interface TypeCardProps {
  type: MaterialType
  gearHref: string
  onEdit?: () => void
  onDelete?: () => void
}

/** A material type with its product data summarized. */
function TypeCard({ type, gearHref, onEdit, onDelete }: TypeCardProps) {
  const product = [type.manufacturer, type.model].filter(Boolean).join(' ')
  const standards = splitStandards(type.standards)
  // Catalog types are named after the product; no need to say it twice.
  const productLine = product && product !== type.name ? product : ''
  return (
    <li className="type-card">
      <div className="type-card-head">
        <span className="type-card-icon" aria-hidden="true">
          <Icon name={type.catalog_key ? 'verified' : 'category'} />
        </span>
        <div className="type-card-title">
          <h2 className="type-card-name">{type.name}</h2>
          {(productLine || type.part_number) && (
            <span className="type-card-product">
              {[productLine, type.part_number && `Art.-Nr. ${type.part_number}`].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>
      </div>
      <ul className="type-tags" aria-label="Eigenschaften">
        <li className="type-tag is-interval">
          <Icon name="event-upcoming" size={16} />
          {intervalLabel(type.check_interval_days)}
        </li>
        {type.category && <li className="type-tag">{categoryLabel[type.category]}</li>}
        {type.material && <li className="type-tag">{gearMaterialLabel[type.material]}</li>}
        {Boolean(type.lifespan_years) && <li className="type-tag">Lebensdauer {type.lifespan_years} J.</li>}
        {standards.slice(0, 3).map((s) => (
          <li key={s} className="type-tag">
            {s}
          </li>
        ))}
        {standards.length > 3 && <li className="type-tag">+{standards.length - 3}</li>}
        {type.catalog_key && (
          <li className="type-tag">
            <Icon name="verified" size={16} />
            Aus dem Katalog
          </li>
        )}
      </ul>
      <div className="type-links">
        <a className="gear-external" href={gearHref}>
          <Icon name="inventory" size={18} />
          <span>Material anzeigen</span>
        </a>
        {type.manual_url && <ExternalLink href={type.manual_url}>Gebrauchsanleitung</ExternalLink>}
        {type.product_url && <ExternalLink href={type.product_url}>Produktseite</ExternalLink>}
        {(onEdit || onDelete) && (
          <div className="type-card-actions">
            {onEdit && <IconButton icon="edit" label={`${type.name} bearbeiten`} onClick={onEdit} />}
            {onDelete && (
              <IconButton icon="delete" label={`${type.name} löschen`} onClick={onDelete} />
            )}
          </div>
        )}
      </div>
    </li>
  )
}
