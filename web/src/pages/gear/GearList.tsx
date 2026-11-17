import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { searchMaterials, type MaterialSearch } from '../../api'
import { formatDate, materialName } from '../../format'
import { useDebounced, useMaterialTypes } from '../../hooks'
import { link, navigate, useRouteQuery } from '../../route'
import { useSession } from '../../session'
import type { MaterialSummary, MaterialType } from '../../types'
import {
  Button,
  Chip,
  EmptyState,
  Icon,
  IconButton,
  Menu,
  Notice,
  PageHeader,
  Skeleton,
  TextField,
  useSnackbar,
  type MenuTriggerProps,
} from '../../ui'
import { MaterialForm } from '../MaterialForm'
import { StatePill, StateTile } from './bits'
import {
  defaultFilters,
  filtersFromQuery,
  LIST_PARAMS,
  rememberList,
  restoreList,
  useGearListChanges,
  type GearFilters,
  type GearResult,
  type StatusFilter,
} from './listStore'
import { DUE_SOON_DAYS, gearStatus, shortDays } from './status'

const PAGE_SIZE = 50

const statusLabel: Record<StatusFilter, string> = {
  active: 'Aktiv',
  inactive: 'Inaktiv',
  all: 'Aktiv und inaktiv',
}

export interface GearListProps {
  /** The gear shown next to the list in the two-pane layout. */
  selectedId?: number
  /** Two-pane layout: the list scrolls on its own beside the detail. */
  split?: boolean
}

/**
 * The searchable gear list of the organization. Deep links: "?neu=TAG" opens
 * the form for new gear with that tag (the scan FAB uses it for unknown
 * tags), "?ueberfaellig=1" and "?faellig=N" start with that filter.
 */
export function GearList({ selectedId, split = false }: GearListProps) {
  const { can, path, organization } = useSession()
  const canEdit = can('inspector')
  const types = useMaterialTypes()
  const query = useRouteQuery()
  const snackbar = useSnackbar()

  const [restored] = useState(() => restoreList(organization.id))
  const [filters, setFilters] = useState<GearFilters>(
    () => filtersFromQuery(query) ?? restored?.filters ?? defaultFilters,
  )
  // null: form closed. A string: form open, starting with that tag ID.
  const [creating, setCreating] = useState<string | null>(() =>
    canEdit ? new URLSearchParams(query).get('neu') : null,
  )
  const [result, setResult] = useState<GearResult | null>(restored?.result ?? null)
  const [failed, setFailed] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [version, setVersion] = useState(0)

  const paneRef = useRef<HTMLDivElement>(null)
  const scrollTop = useRef(restored?.scrollTop ?? 0)
  const resultRef = useRef(result)

  // Deep-link parameters are applied once and then dropped from the URL, so
  // the back button returns to the list as the user left it.
  useEffect(() => {
    if (selectedId !== undefined) return
    const params = new URLSearchParams(query)
    if (!LIST_PARAMS.some((name) => params.has(name))) return
    const fromQuery = filtersFromQuery(query)
    if (fromQuery) setFilters(fromQuery)
    const tag = params.get('neu')
    if (tag !== null && canEdit) setCreating(tag)
    navigate(path('/material'), { replace: true })
  }, [query, canEdit, path, selectedId])

  const q = useDebounced(filters.search.trim(), 300)
  const search = useMemo<MaterialSearch>(() => {
    const { status, typeId, due } = filters
    return {
      q: q || undefined,
      // Overdue and due soon only exist for gear in use.
      active: due !== null ? true : status === 'all' ? undefined : status === 'active',
      materialTypeId: typeId ?? undefined,
      overdue: due === 'overdue' || undefined,
      dueWithinDays: typeof due === 'number' ? due : undefined,
    }
  }, [q, filters])
  const key = JSON.stringify(search)

  useEffect(() => {
    resultRef.current = result
  }, [result])

  useEffect(() => {
    let cancelled = false
    // Coming back, reload as many rows as were shown so the scroll position still fits.
    const current = resultRef.current
    const limit = Math.max(PAGE_SIZE, current?.key === key ? current.items.length : 0)
    // One extra row tells whether there is more, without a count query.
    searchMaterials({ ...search, limit: limit + 1 })
      .then((items) => {
        if (cancelled) return
        setResult({ key, items: items.slice(0, limit), more: items.length > limit })
        setFailed(false)
      })
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [search, key, version])

  useGearListChanges(useCallback(() => setVersion((v) => v + 1), []))

  // Remember where the user was, for the way back from a detail page.
  useEffect(() => {
    rememberList({ orgId: organization.id, filters, result, scrollTop: scrollTop.current })
  }, [organization.id, filters, result])

  useEffect(() => {
    if (split) return
    const onScroll = () => {
      scrollTop.current = window.scrollY
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      rememberList({ orgId: organization.id, filters, result, scrollTop: scrollTop.current })
    }
  })

  useLayoutEffect(() => {
    if (!restored?.result) return
    if (split) {
      const pane = paneRef.current
      if (!pane) return
      pane.scrollTop = restored.scrollTop
      pane.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' })
    } else {
      window.scrollTo(0, restored.scrollTop)
    }
    // Only on the first render, when the restored rows are on screen.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function loadMore() {
    if (!result) return
    setLoadingMore(true)
    try {
      const items = await searchMaterials({
        ...search,
        limit: PAGE_SIZE + 1,
        offset: result.items.length,
      })
      setResult((current) =>
        current?.key === key
          ? {
              key,
              items: [...current.items, ...items.slice(0, PAGE_SIZE)],
              more: items.length > PAGE_SIZE,
            }
          : current,
      )
    } catch {
      snackbar.show('Weitere Teile konnten nicht geladen werden.')
    } finally {
      setLoadingMore(false)
    }
  }

  const update = (change: Partial<GearFilters>) => setFilters((f) => ({ ...f, ...change }))
  const toggleDue = (due: GearFilters['due']) =>
    update({ due: filters.due === due ? null : due, status: 'active' })

  const typeById = useMemo(() => new Map((types ?? []).map((t) => [t.id, t])), [types])
  const items = result?.items ?? null
  const searching = result?.key !== key && !failed
  const filtered =
    Boolean(q) || filters.status !== 'active' || filters.typeId !== null || filters.due !== null
  const dueDays = typeof filters.due === 'number' ? filters.due : DUE_SOON_DAYS
  const typeName = filters.typeId !== null ? typeById.get(filters.typeId)?.name : undefined

  const header = (
    <PageHeader
      title="Material"
      subtitle={
        items && !searching
          ? `${result?.more ? `Mehr als ${items.length}` : items.length} ${items.length === 1 && !result?.more ? 'Teil' : 'Teile'}${filtered ? ' gefunden' : ''}`
          : undefined
      }
      actions={
        canEdit && (
          <>
            <Button icon="add" onClick={() => setCreating('')}>
              Neues Material
            </Button>
            <Menu
              label="Weitere Aktionen"
              align="end"
              items={[
                {
                  key: 'bulk',
                  label: 'Mehrere Teile ändern',
                  icon: 'edit-note',
                  href: link(path('/material/aendern')),
                },
                {
                  key: 'import',
                  label: 'CSV importieren',
                  icon: 'upload-file',
                  href: link(path('/import')),
                },
              ]}
              trigger={(props) => (
                <IconButton icon="more-vert" label="Weitere Aktionen" variant="tonal" {...props} />
              )}
            />
          </>
        )
      }
    />
  )

  return (
    <div
      ref={paneRef}
      className={split ? 'gear-list is-split' : 'gear-list'}
      onScroll={
        split
          ? (event) => {
              scrollTop.current = event.currentTarget.scrollTop
            }
          : undefined
      }
    >
      {header}

      <div className="gear-filters" role="search">
        <TextField
          label="Material suchen"
          hideLabel
          type="search"
          icon="search"
          placeholder="Tag-ID oder Bezeichnung"
          value={filters.search}
          onChange={(search) => update({ search })}
          enterKeyHint="search"
        />
        <div className="gear-chips" role="group" aria-label="Filter">
          <Chip
            variant="filter"
            label="Überfällig"
            icon="warning"
            selected={filters.due === 'overdue'}
            onClick={() => toggleDue('overdue')}
          />
          <Chip
            variant="filter"
            label={dueDays === DUE_SOON_DAYS ? 'Bald fällig' : `Fällig in ${dueDays} Tagen`}
            icon="schedule"
            selected={typeof filters.due === 'number'}
            onClick={() => toggleDue(dueDays)}
          />
          <Menu
            label="Status"
            items={(Object.keys(statusLabel) as StatusFilter[]).map((s) => ({
              key: s,
              label: statusLabel[s],
              selected: filters.status === s,
              onSelect: () => update({ status: s, due: s === 'active' ? filters.due : null }),
            }))}
            trigger={(props) => (
              <MenuChip
                {...props}
                label={statusLabel[filters.status]}
                selected={filters.status !== 'active'}
                prefix="Status"
              />
            )}
          />
          <Menu
            label="Materialtyp"
            items={[
              {
                key: 'all',
                label: 'Alle Typen',
                selected: filters.typeId === null,
                onSelect: () => update({ typeId: null }),
              },
              ...(types ?? []).map((t) => ({
                key: String(t.id),
                label: t.name,
                selected: filters.typeId === t.id,
                onSelect: () => update({ typeId: t.id }),
              })),
            ]}
            trigger={(props) => (
              <MenuChip
                {...props}
                label={typeName ?? 'Alle Typen'}
                selected={filters.typeId !== null}
                prefix="Materialtyp"
              />
            )}
          />
          {filtered && (
            <Button
              variant="text"
              size="sm"
              icon="close"
              onClick={() => setFilters(defaultFilters)}
            >
              Zurücksetzen
            </Button>
          )}
        </div>
      </div>

      {failed && items !== null && (
        <Notice variant="error">
          Die Liste konnte nicht aktualisiert werden.{' '}
          <button type="button" className="gear-inline-action" onClick={() => setVersion((v) => v + 1)}>
            Erneut versuchen
          </button>
        </Notice>
      )}

      {items === null && failed && (
        <EmptyState
          icon="error"
          title="Fehler beim Laden"
          action={
            <Button variant="tonal" icon="refresh" onClick={() => setVersion((v) => v + 1)}>
              Erneut versuchen
            </Button>
          }
        >
          <p>Das Material konnte nicht geladen werden.</p>
        </EmptyState>
      )}

      {items === null && !failed && <GearListSkeleton />}

      {items?.length === 0 && !searching && (
        <NoGear
          filters={filters}
          query={q}
          filtered={filtered}
          canEdit={canEdit}
          onReset={() => setFilters(defaultFilters)}
          onCreate={() => setCreating('')}
          importHref={link(path('/import'))}
        />
      )}

      {items && items.length > 0 && (
        <ul
          className={searching ? 'gear-rows is-stale' : 'gear-rows'}
          aria-busy={searching || undefined}
          aria-label="Material"
        >
          {items.map((m) => (
            <GearRow
              key={m.id}
              material={m}
              type={typeById.get(m.material_type_id)}
              href={link(path(`/material/${m.id}`))}
              selected={m.id === selectedId}
            />
          ))}
        </ul>
      )}

      {result?.more && !searching && (
        <div className="gear-more">
          <Button variant="tonal" icon="expand-more" onClick={loadMore} busy={loadingMore}>
            Mehr laden
          </Button>
        </div>
      )}

      {creating !== null && types && (
        <MaterialForm
          types={types}
          material={null}
          initialTag={creating}
          onClose={() => setCreating(null)}
          onSaved={(material) => {
            snackbar.show(`„${materialName(material)}“ angelegt.`)
            setCreating(null)
            navigate(path(`/material/${material.id}`))
          }}
        />
      )}
    </div>
  )
}

interface MenuChipProps extends MenuTriggerProps {
  label: string
  /** What the chip filters, for screen readers. */
  prefix: string
  selected: boolean
}

/** A filter chip that opens a menu of choices. */
function MenuChip({ label, prefix, selected, ...trigger }: MenuChipProps) {
  return (
    <button
      type="button"
      className={selected ? 'chip chip-filter is-selected gear-menu-chip' : 'chip chip-filter gear-menu-chip'}
      {...trigger}
    >
      <span>
        <span className="visually-hidden">{prefix}: </span>
        {label}
      </span>
      <Icon name="expand-more" size={18} />
    </button>
  )
}

interface GearRowProps {
  material: MaterialSummary
  type: MaterialType | undefined
  href: string
  selected: boolean
}

/** One piece of gear: status shape, name, type, tag ID, last inspection and a status label. */
function GearRow({ material, type, href, selected }: GearRowProps) {
  const status = gearStatus(material, type)
  const name = materialName(material)
  let pill: string | null = null
  if (status.state === 'overdue') pill = 'Überfällig'
  else if (status.state === 'due-soon' && status.days !== null) pill = `Fällig ${shortDays(status.days)}`
  else if (status.state === 'inactive') pill = 'Inaktiv'

  return (
    <li className={selected ? 'gear-row is-selected' : 'gear-row'}>
      <a className="gear-row-link" href={href} aria-current={selected ? 'page' : undefined}>
        <StateTile state={status.state} />
        <span className="gear-row-text">
          <span className="gear-row-title">{name}</span>
          <span className="gear-row-meta">
            {material.material_type_name}
            {material.alt_name && material.tag_id && (
              <>
                {' · '}
                <span className="gear-mono">{material.tag_id}</span>
              </>
            )}
          </span>
          <span className="gear-row-check">
            {material.last_check_date
              ? `Geprüft ${formatDate(material.last_check_date)}`
              : 'Noch nicht geprüft'}
          </span>
        </span>
        {pill && (
          <span className="gear-row-side">
            <StatePill state={status.state}>{pill}</StatePill>
          </span>
        )}
      </a>
    </li>
  )
}

function GearListSkeleton() {
  return (
    <ul className="gear-rows" aria-busy="true" aria-label="Material wird geladen">
      {Array.from({ length: 6 }, (_, i) => (
        <li key={i} className="gear-row">
          <span className="gear-row-link">
            <Skeleton shape="circle" width={44} height={44} />
            <span className="gear-row-text">
              <Skeleton width="55%" />
              <Skeleton width="80%" />
            </span>
          </span>
        </li>
      ))}
    </ul>
  )
}

interface NoGearProps {
  filters: GearFilters
  query: string
  filtered: boolean
  canEdit: boolean
  onReset: () => void
  onCreate: () => void
  importHref: string
}

/** The empty list: nothing yet, nothing due, or nothing matching. */
function NoGear({ filters, query, filtered, canEdit, onReset, onCreate, importHref }: NoGearProps) {
  if (!filtered) {
    return (
      <EmptyState
        icon="inventory"
        title="Noch kein Material"
        action={
          canEdit && (
            <div className="actions gear-center">
              <Button icon="add" onClick={onCreate}>
                Neues Material
              </Button>
              <Button variant="tonal" icon="upload-file" href={importHref}>
                CSV importieren
              </Button>
            </div>
          )
        }
      >
        <p>
          In dieser Organisation ist noch kein Material erfasst.
          {canEdit && ' Scanne einen Tag oder lege ein Teil von Hand an.'}
        </p>
      </EmptyState>
    )
  }

  const onlyDue = filters.due !== null && !query && filters.typeId === null
  if (onlyDue) {
    return (
      <EmptyState
        icon="task-alt"
        title={filters.due === 'overdue' ? 'Nichts überfällig' : 'Nichts bald fällig'}
        action={
          <Button variant="tonal" onClick={onReset}>
            Alles anzeigen
          </Button>
        }
      >
        <p>
          {filters.due === 'overdue'
            ? 'Alle Teile im Einsatz sind rechtzeitig geprüft.'
            : `In den nächsten ${filters.due} Tagen wird keine Prüfung fällig.`}
        </p>
      </EmptyState>
    )
  }

  return (
    <EmptyState
      icon="search"
      title="Kein Treffer"
      action={
        <Button variant="tonal" icon="close" onClick={onReset}>
          Filter zurücksetzen
        </Button>
      }
    >
      <p>
        {query ? `Zu „${query}“ passt kein Material` : 'Kein Material passt zu diesen Filtern'}
        {filters.status === 'active' ? ' im Einsatz.' : '.'}
      </p>
    </EmptyState>
  )
}

/** Shown beside the list on wide screens while no piece is selected. */
export function GearListPlaceholder() {
  return (
    <div className="gear-placeholder">
      <EmptyState icon="inventory" title="Wähle ein Teil aus">
        <p>Status, Produktdaten und Prüfhistorie erscheinen hier. Du kannst auch einen Tag scannen.</p>
      </EmptyState>
    </div>
  )
}
