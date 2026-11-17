import { useEffect, useMemo, useState } from 'react'
import { findMaterialByTag, searchMaterials, type MaterialSearch } from '../api'
import { formatDate, materialName } from '../format'
import { useDebounced, useMaterialTypes } from '../hooks'
import { link, navigate } from '../route'
import { TagScanButtons } from '../scan/TagScanButtons'
import { useSession } from '../session'
import type { MaterialSummary } from '../types'
import {
  Badge,
  Button,
  Card,
  Checkbox,
  List,
  ListItem,
  Notice,
  SelectField,
  TextField,
} from '../ui'
import { MaterialForm } from './MaterialForm'

const PAGE_SIZE = 50

type StatusFilter = 'active' | 'inactive' | 'all'

const statusOptions: { value: StatusFilter; label: string }[] = [
  { value: 'active', label: 'Aktiv' },
  { value: 'inactive', label: 'Inaktiv' },
  { value: 'all', label: 'Alle' },
]

interface Result {
  /** The search this result belongs to. */
  key: string
  items: MaterialSummary[]
  /** Whether the server may have more than what is loaded. */
  more: boolean
}

/**
 * Searchable list of the gear in the current organization. Give it the organization as
 * `key` so it reloads when the organization changes.
 */
export function Materials() {
  const { can } = useSession()
  const canEdit = can('inspector')
  const types = useMaterialTypes()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<StatusFilter>('active')
  const [typeId, setTypeId] = useState<number | 'all'>('all')
  const [overdue, setOverdue] = useState(false)
  // null: form closed. A string: form open, starting with that tag ID.
  const [creating, setCreating] = useState<string | null>(null)
  const [scanError, setScanError] = useState(false)

  const [result, setResult] = useState<Result | null>(null)
  const [failed, setFailed] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)

  const q = useDebounced(query.trim(), 300)
  const filter = useMemo<MaterialSearch>(
    () => ({
      q,
      active: status === 'all' ? undefined : status === 'active',
      materialTypeId: typeId === 'all' ? undefined : typeId,
      overdue,
      limit: PAGE_SIZE,
    }),
    [q, status, typeId, overdue],
  )
  const key = JSON.stringify(filter)

  useEffect(() => {
    let cancelled = false
    searchMaterials(filter)
      .then((items) => {
        if (cancelled) return
        setResult({ key, items, more: items.length === PAGE_SIZE })
        setFailed(false)
      })
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [filter, key])

  async function loadMore() {
    if (!result) return
    setLoadingMore(true)
    try {
      const items = await searchMaterials({ ...filter, offset: result.items.length })
      setResult((current) =>
        current?.key === key
          ? { key, items: [...current.items, ...items], more: items.length === PAGE_SIZE }
          : current,
      )
    } catch {
      setFailed(true)
    } finally {
      setLoadingMore(false)
    }
  }

  /** Opens the scanned material, or offers to create it if it is unknown. */
  async function openTag(tag: string) {
    setScanError(false)
    try {
      const match = await findMaterialByTag(tag)
      if (match) navigate(`/material/${match.id}`)
      else if (canEdit) setCreating(tag)
      else setScanError(true)
    } catch {
      setScanError(true)
    }
  }

  const items = result?.items ?? null
  const searching = result?.key !== key

  return (
    <Card
      title="Material"
      actions={
        <>
          <TagScanButtons size="sm" onTag={openTag} />
          {canEdit && (
            <Button size="sm" onClick={() => setCreating('')}>
              Neues Material
            </Button>
          )}
        </>
      }
    >
      <div className="filters">
        <TextField
          label="Suche"
          type="search"
          placeholder="Tag-ID oder Bezeichnung"
          value={query}
          onChange={setQuery}
        />
        <SelectField label="Status" options={statusOptions} value={status} onChange={setStatus} />
        <SelectField<number | 'all'>
          label="Materialtyp"
          options={[
            { value: 'all', label: 'Alle Typen' },
            ...(types ?? []).map((t) => ({ value: t.id, label: t.name })),
          ]}
          value={typeId}
          onChange={setTypeId}
        />
        <Checkbox label="Nur überfällige" checked={overdue} onChange={setOverdue} />
      </div>

      {scanError && (
        <Notice variant="error">Zum gescannten Code wurde in dieser Organisation nichts gefunden.</Notice>
      )}
      {failed && <Notice variant="error">Das Material konnte nicht geladen werden.</Notice>}
      {canEdit && (
        <a className="back" href={link('/material/aendern')}>
          Mehrere Teile auf einmal ändern →
        </a>
      )}
      {items === null && !failed && <p className="muted">Lädt …</p>}
      {items?.length === 0 && !searching && (
        <p className="muted">
          {q || status !== 'active' || typeId !== 'all' || overdue
            ? 'Kein Material passt zu dieser Suche.'
            : 'In dieser Organisation gibt es noch kein Material.'}
        </p>
      )}

      {items && items.length > 0 && (
        <div aria-busy={searching || undefined} className={searching ? 'stale' : undefined}>
          <List>
            {items.map((m) => (
              <ListItem
                key={m.id}
                href={link(`/material/${m.id}`)}
                title={
                  <>
                    {materialName(m)} <MaterialBadges material={m} />
                  </>
                }
                detail={`${m.material_type_name} · ${m.alt_name ? `${m.uuid} · ` : ''}geprüft ${formatDate(m.last_check_date)}`}
              />
            ))}
          </List>
        </div>
      )}

      {result?.more && !searching && (
        <Button variant="secondary" onClick={loadMore} busy={loadingMore}>
          Mehr laden
        </Button>
      )}

      {creating !== null && types && (
        <MaterialForm
          types={types}
          material={null}
          initialTag={creating}
          onClose={() => setCreating(null)}
          onSaved={(material) => navigate(`/material/${material.id}`)}
        />
      )}
    </Card>
  )
}

export function MaterialBadges({ material }: { material: MaterialSummary }) {
  return (
    <>
      {!material.active && <Badge>Inaktiv</Badge>}
      {material.active && material.is_overdue && <Badge variant="danger">Überfällig</Badge>}
    </>
  )
}
