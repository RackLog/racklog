import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { bulkUpdateMaterials, searchMaterials, type MaterialSearch } from '../../api'
import { signal } from '../../feedback'
import { materialName } from '../../format'
import { useCollections, useDebounced, useMaterialTypes } from '../../hooks'
import { link, navigate, useRouteQuery } from '../../route'
import { searchText } from '../../searchText'
import { ScanDialog } from '../../scan/ScanDialog'
import { nfcSupported, watchNfcTags } from '../../scanner'
import { productSerial } from '../../scanner/productCode'
import { useSession } from '../../session'
import type { MaterialSummary, MaterialType } from '../../types'
import {
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  Icon,
  IconButton,
  Menu,
  Notice,
  PageHeader,
  Skeleton,
  TextField,
  useSnackbar,
  type IconName,
  type MenuTriggerProps,
} from '../../ui'
import { MaterialForm } from '../MaterialForm'
import { CheckMark, GearLine, StateMark, StateWord } from './bits'
import { handToBulkEdit } from './bulkHandoff'
import { joinParts } from './joinParts'
import {
  clearScanOpened,
  defaultFilters,
  filtersFromQuery,
  invalidateGearList,
  LIST_PARAMS,
  markScanOpened,
  nfcSearchWanted,
  rememberedSort,
  rememberList,
  rememberSort,
  restoreList,
  scanOpenedId,
  setNfcSearchWanted,
  useGearListChanges,
  type GearFilters,
  type GearResult,
  type GearSort,
  type StatusFilter,
} from './listStore'
import { DUE_SOON_DAYS, gearStatus, stateLook, statusWord } from './status'
import { dialogOpen, formatDay, looksLikeTag, pieces, typingInField } from './util'

const PAGE_SIZE = 50
/**
 * Sorting by name, last inspection or type only means something across the
 * whole list, so those orders load everything up to this many rows at once.
 */
const WHOLE_LIST_LIMIT = 2000
/** Overdue and due-soon gear is fetched on its own, up to this many each. */
const PRIORITY_LIMIT = 1000

const statusLabel: Record<StatusFilter, string> = {
  active: 'Aktiv',
  inactive: 'Inaktiv',
  all: 'Aktiv + inaktiv',
}

const sortLabel: Record<GearSort, string> = {
  due: 'Fälligkeit',
  name: 'Name',
  checked: 'Zuletzt geprüft',
  type: 'Typ',
  created: 'Neu erfasst',
}

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' })

/** Overdue first, then due soon, then the rest, then inactive gear. */
function bucket(material: MaterialSummary, type: MaterialType | undefined): number {
  if (!material.active) return 3
  if (material.is_overdue) return 0
  return gearStatus(material, type).state === 'due-soon' ? 1 : 2
}

/** Adds rows that are not in `items` yet, keeping the order of first appearance. */
function union(items: MaterialSummary[], more: MaterialSummary[]): MaterialSummary[] {
  const seen = new Set(items.map((m) => m.id))
  return [...items, ...more.filter((m) => !seen.has(m.id) && seen.add(m.id))]
}

/**
 * One page of the search. When there is more than one page, the overdue and
 * the due-soon gear of the same search are fetched as well, so sorting them
 * first never leaves any behind "Mehr laden".
 */
async function fetchPage(search: MaterialSearch, limit: number): Promise<Omit<GearResult, 'key'>> {
  // One extra row tells whether there is more, without a count query.
  const page = await searchMaterials({ ...search, limit: limit + 1 })
  const main = page.slice(0, limit)
  const more = page.length > limit
  const plain = !search.overdue && !search.dueWithinDays && search.active !== false
  if (!more || !plain) return { items: main, loaded: main.length, more }
  const [overdue, soon] = await Promise.all([
    searchMaterials({ ...search, active: true, overdue: true, limit: PRIORITY_LIMIT }),
    searchMaterials({ ...search, active: true, dueWithinDays: DUE_SOON_DAYS, limit: PRIORITY_LIMIT }),
  ])
  return { items: union(union(overdue, soon), main), loaded: main.length, more }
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
 *
 * Scanning: a search whose only result has exactly that tag ID or serial number opens it
 * (after Enter, the debounce, a camera or NFC scan). Leaving a piece opened
 * that way brings back an empty, focused search for the next scan; any other
 * visit to a piece keeps the list as it was.
 */
export function GearList({ selectedId, split = false }: GearListProps) {
  const { can, path, organization } = useSession()
  const canEdit = can('inspector')
  const types = useMaterialTypes()
  const collections = useCollections()
  const query = useRouteQuery()
  const snackbar = useSnackbar()
  const withNfc = nfcSupported()

  // Back from a piece the search opened by its tag: start fresh.
  const [returning] = useState(() => {
    const opened = scanOpenedId(organization.id)
    if (opened === null || opened === selectedId) return false
    clearScanOpened()
    return true
  })
  const [restored] = useState(() => restoreList(organization.id))
  const [sort, setSort] = useState<GearSort>(rememberedSort)
  const [filters, setFilters] = useState<GearFilters>(() => {
    const start = filtersFromQuery(query) ?? restored?.filters ?? defaultFilters
    return returning ? { ...start, search: '' } : start
  })
  // null: form closed. A string: form open, starting with that tag ID.
  const [creating, setCreating] = useState<string | null>(() =>
    canEdit ? new URLSearchParams(query).get('neu') : null,
  )
  const [result, setResult] = useState<GearResult | null>(returning ? null : (restored?.result ?? null))
  const [failed, setFailed] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [version, setVersion] = useState(0)
  const [scanning, setScanning] = useState(false)
  const [nfcOn, setNfcOn] = useState(() => withNfc && nfcSearchWanted())
  const [nfcFailed, setNfcFailed] = useState(false)
  // A search to run now instead of after the debounce (Enter, a scan).
  const [instant, setInstant] = useState<string | null>(null)
  // The gear ticked while picking, by ID; null while not picking. It stays
  // across searches and filters, so several searches can add to it.
  const [picked, setPicked] = useState<Map<number, MaterialSummary> | null>(null)
  const [pickingAll, setPickingAll] = useState(false)
  // The collection the picked gear is about to go into; id 0 takes it out.
  const [moveTo, setMoveTo] = useState<{ id: number; name: string } | null>(null)
  const [moving, setMoving] = useState(false)
  const [moveError, setMoveError] = useState<string | null>(null)

  const paneRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const scrollTop = useRef(returning ? 0 : (restored?.scrollTop ?? 0))
  const resultRef = useRef(result)
  // What the user asked for by typing or scanning; only such a search may open a piece.
  const wanted = useRef<string | null>(null)
  const typed = useRef(filters.search.trim())
  // While picking, a scan ticks the piece it names instead of opening it.
  const pickScanned = useRef<((material: MaterialSummary) => void) | null>(null)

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

  const trimmed = filters.search.trim()
  const debounced = useDebounced(trimmed, 300)
  const q = instant === trimmed ? trimmed : debounced
  const search = useMemo<MaterialSearch>(() => {
    const { status, typeId, due, collection } = filters
    return {
      collection: collection ?? undefined,
      q: q || undefined,
      // Overdue and due soon only exist for gear in use.
      active: due !== null ? true : status === 'all' ? undefined : status === 'active',
      materialTypeId: typeId ?? undefined,
      overdue: due === 'overdue' || undefined,
      dueWithinDays: typeof due === 'number' ? due : undefined,
    }
  }, [q, filters])
  const wholeList = sort === 'name' || sort === 'checked' || sort === 'type'
  const key = JSON.stringify({ ...search, wholeList })

  useEffect(() => {
    resultRef.current = result
    typed.current = trimmed
    pickScanned.current = picked
      ? (material) => {
          setPicked((current) => current && new Map(current).set(material.id, material))
          // Empty again for the next scan, as after opening a piece.
          setFilters((f) => ({ ...f, search: '' }))
          signal('success')
          snackbar.show(`„${materialName(material)}“ ausgewählt.`)
        }
      : null
  })

  const openPiece = useCallback(
    (id: number) => {
      markScanOpened(organization.id, id)
      navigate(path(`/material/${id}`))
    },
    [organization.id, path],
  )

  useEffect(() => {
    let cancelled = false
    // Coming back, reload as many rows as were shown so the scroll position still fits.
    const current = resultRef.current
    const limit = wholeList ? WHOLE_LIST_LIMIT : Math.max(PAGE_SIZE, current?.key === key ? current.loaded : 0)
    fetchPage(search, limit)
      .then((page) => {
        if (cancelled) return
        setResult({ key, ...page })
        setFailed(false)
        // A scan or a typed tag ID or serial number that names exactly one
        // piece opens it; like the search, whatever the case or the separators.
        // So does a manufacturer's code with the serial number of that piece.
        const asked = wanted.current
        const only = page.items.length === 1 ? page.items[0] : null
        const serialInCode = productSerial(q).toLowerCase()
        if (
          asked &&
          q &&
          only &&
          asked.toLowerCase() === q.toLowerCase() &&
          typed.current.toLowerCase() === q.toLowerCase() &&
          searchText(q) !== '' &&
          (searchText(only.tag_id) === searchText(q) ||
            searchText(only.serial_number ?? '') === searchText(q) ||
            (serialInCode !== '' && only.serial_number?.toLowerCase() === serialInCode))
        ) {
          wanted.current = null
          if (pickScanned.current) pickScanned.current(only)
          else openPiece(only.id)
        }
      })
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [search, key, q, version, openPiece, wholeList])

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
    if (returning) {
      if (split && paneRef.current) paneRef.current.scrollTop = 0
      else window.scrollTo(0, 0)
      inputRef.current?.focus({ preventScroll: true })
      return
    }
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

  /** Puts a tag into the search and runs it right away. */
  const runNow = useCallback((text: string) => {
    const value = text.trim()
    setFilters((f) => ({ ...f, search: value }))
    setInstant(value)
    wanted.current = value
  }, [])

  // Continuous NFC while switched on: every tag goes into the search.
  useEffect(() => {
    if (!nfcOn) return
    const abort = new AbortController()
    watchNfcTags(abort.signal, runNow, {
      onError: () => {
        if (!abort.signal.aborted) signal('error')
      },
    }).catch(() => {
      if (abort.signal.aborted) return
      setNfcOn(false)
      setNfcSearchWanted(false)
      setNfcFailed(true)
      signal('error')
    })
    return () => abort.abort()
  }, [nfcOn, runNow])

  // A hand scanner types into whatever has the focus. Keys typed while no
  // field has it go to the search; beside a piece the search opened, the
  // search starts empty. "+" stays with the detail page (pass).
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key.length !== 1 || event.key === ' ' || event.key === '+') return
      if (typingInField(event.target) || dialogOpen()) return
      const input = inputRef.current
      if (!input) return
      if (selectedId !== undefined && scanOpenedId(organization.id) === selectedId) {
        clearScanOpened()
        input.value = ''
        setFilters((f) => ({ ...f, search: '' }))
      }
      input.focus({ preventScroll: true })
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [selectedId, organization.id])

  async function loadMore() {
    if (!result) return
    setLoadingMore(true)
    try {
      const page = await searchMaterials({ ...search, limit: PAGE_SIZE + 1, offset: result.loaded })
      setResult((current) =>
        current?.key === key
          ? {
              key,
              items: union(current.items, page.slice(0, PAGE_SIZE)),
              loaded: current.loaded + Math.min(page.length, PAGE_SIZE),
              more: page.length > PAGE_SIZE,
            }
          : current,
      )
    } catch {
      snackbar.show('Mehr laden fehlgeschlagen.')
    } finally {
      setLoadingMore(false)
    }
  }

  // Escape ends picking, unless a field, a dialog or a menu takes it: in the
  // search it only empties the search.
  const picking = picked !== null
  useEffect(() => {
    if (!picking) return
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || dialogOpen()) return
      if (typingInField(event.target)) return
      if (document.querySelector('[role="menu"]')) return
      setPicked(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [picking])

  function toggle(material: MaterialSummary) {
    setPicked((current) => {
      if (!current) return current
      const next = new Map(current)
      if (!next.delete(material.id)) next.set(material.id, material)
      return next
    })
  }

  /** Ticks everything the search finds, also what is not loaded yet. */
  async function pickAll() {
    if (!result) return
    let rows = result.items
    if (result.more) {
      setPickingAll(true)
      try {
        rows = await searchMaterials({ ...search, limit: WHOLE_LIST_LIMIT })
      } catch {
        snackbar.show('Nicht alle geladen.')
        return
      } finally {
        setPickingAll(false)
      }
    }
    setPicked((current) => current && new Map([...current, ...rows.map((m) => [m.id, m] as const)]))
  }

  function unpickShown() {
    setPicked((current) => {
      if (!current) return current
      const next = new Map(current)
      for (const m of result?.items ?? []) next.delete(m.id)
      return next
    })
  }

  async function move() {
    if (!picked || !moveTo) return
    setMoving(true)
    setMoveError(null)
    try {
      const count = await bulkUpdateMaterials({
        uuids: [...picked.values()].map((m) => m.uuid),
        collection_id: moveTo.id,
      })
      snackbar.show(
        moveTo.id === 0 ? `${pieces(count)} aus der Sammlung genommen.` : `${pieces(count)} in „${moveTo.name}“.`,
      )
      invalidateGearList()
      setMoveTo(null)
      setPicked(null)
    } catch {
      setMoveError('Nicht gespeichert.')
    } finally {
      setMoving(false)
    }
  }

  function editPicked() {
    if (!picked) return
    handToBulkEdit([...picked.values()])
    navigate(path('/material/aendern'))
  }

  const update = (change: Partial<GearFilters>) => setFilters((f) => ({ ...f, ...change }))
  const toggleDue = (due: GearFilters['due']) =>
    update({ due: filters.due === due ? null : due, status: 'active' })

  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    runNow(event.currentTarget.value)
  }

  const typeById = useMemo(() => new Map((types ?? []).map((t) => [t.id, t])), [types])
  const sorted = useMemo(() => {
    const rows = result?.items ?? null
    if (!rows) return null
    if (sort === 'created') return rows

    const keyed = rows.map((m, index) => {
      const type = typeById.get(m.material_type_id)
      return { m, index, rank: bucket(m, type), days: gearStatus(m, type).days }
    })
    const byName = (a: MaterialSummary, b: MaterialSummary) => collator.compare(materialName(a), materialName(b))
    const order: Record<Exclude<GearSort, 'created'>, (a: (typeof keyed)[number], b: (typeof keyed)[number]) => number> = {
      // What needs attention first, and within a group the nearest due date.
      due: (a, b) => a.rank - b.rank || (a.days ?? Infinity) - (b.days ?? Infinity),
      name: (a, b) => byName(a.m, b.m),
      // Most recently inspected first; never inspected last.
      checked: (a, b) => (b.m.last_check_date ?? '').localeCompare(a.m.last_check_date ?? ''),
      type: (a, b) => collator.compare(a.m.material_type_name, b.m.material_type_name) || byName(a.m, b.m),
    }
    return keyed.sort((a, b) => order[sort](a, b) || a.index - b.index).map((row) => row.m)
  }, [result, typeById, sort])
  const items = sorted
  const searching = result?.key !== key && !failed
  const filtered =
    Boolean(q) ||
    filters.status !== 'active' ||
    filters.typeId !== null ||
    filters.due !== null ||
    filters.collection !== null
  const dueDays = typeof filters.due === 'number' ? filters.due : DUE_SOON_DAYS
  const typeName = filters.typeId !== null ? typeById.get(filters.typeId)?.name : undefined
  const collectionName =
    filters.collection === 'none'
      ? 'Ohne Sammlung'
      : filters.collection !== null
        ? (collections?.find((c) => c.id === filters.collection)?.name ?? 'Sammlung')
        : undefined
  const count = items && !searching ? `${result?.more ? '> ' : ''}${items.length}` : null
  const allShownPicked =
    picked !== null && !result?.more && (items?.length ?? 0) > 0 && (items ?? []).every((m) => picked.has(m.id))
  const pickedList = picked ? [...picked.values()] : []
  // A piece is in one collection at most, so moving takes it out of another.
  const elsewhere = moveTo
    ? pickedList.filter((m) => m.collection_id !== undefined && m.collection_id !== moveTo.id).length
    : 0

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
      <PageHeader
        title={
          picked ? (picked.size > 0 ? `${picked.size} ausgewählt` : 'Auswählen') : count !== null ? `Material · ${count}` : 'Material'
        }
        actions={
          picked ? (
            <Button
              variant="text"
              icon={allShownPicked ? 'close' : 'checklist'}
              busy={pickingAll}
              // Only once the list shows what the search asks for.
              disabled={!items?.length || searching || trimmed !== q}
              onClick={allShownPicked ? unpickShown : () => void pickAll()}
            >
              {allShownPicked ? 'Alle abwählen' : 'Alle auswählen'}
            </Button>
          ) : (
            canEdit && (
            <>
              <Button variant="tonal" icon="bolt" href={link(path('/multi'))} className="gear-head-action">
                Multimodus
              </Button>
              <Button icon="add" onClick={() => setCreating('')} className="gear-head-action">
                Neu
              </Button>
              <Menu
                label="Weitere Aktionen"
                align="end"
                items={[
                  {
                    key: 'pick',
                    label: 'Auswählen',
                    supporting: 'In der Liste antippen, dann Sammlung oder ändern',
                    icon: 'checklist',
                    onSelect: () => setPicked(new Map()),
                  },
                  {
                    key: 'bulk',
                    label: 'Mehrere Teile ändern',
                    supporting: 'Teile per Scan sammeln und gemeinsam ändern',
                    icon: 'edit-note',
                    href: link(path('/material/aendern')),
                  },
                  {
                    key: 'import',
                    label: 'Importieren',
                    supporting: 'Scannable-Export oder eigene Liste',
                    icon: 'upload-file',
                    href: link(path('/import')),
                  },
                ]}
                trigger={(props) => <IconButton icon="more-vert" label="Weitere Aktionen" {...props} />}
              />
            </>
            )
          )
        }
      />

      <div className="gear-filters" role="search">
        <div className="gear-search">
          <div className="gear-search-box">
            <TextField
              ref={inputRef}
              label="Material suchen"
              hideLabel
              type="search"
              icon="search"
              placeholder="Tag-ID oder Name"
              value={filters.search}
              onChange={(value) => {
                wanted.current = value.trim()
                update({ search: value })
              }}
              onKeyDown={onSearchKey}
              enterKeyHint="search"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
            />
            {filters.search && (
              <IconButton
                icon="close"
                label="Suche leeren"
                size="sm"
                className="gear-search-clear"
                onClick={() => {
                  wanted.current = null
                  update({ search: '' })
                  inputRef.current?.focus()
                }}
              />
            )}
          </div>
          <IconButton
            icon="qr-code-scanner"
            label="Code scannen"
            variant="tonal"
            size="lg"
            onClick={() => setScanning(true)}
          />
          {withNfc && (
            <IconButton
              icon="nfc"
              label={nfcFailed ? 'NFC startet nicht' : nfcOn ? 'NFC aus' : 'NFC fortlaufend lesen'}
              variant={nfcOn ? 'filled' : 'tonal'}
              size="lg"
              selected={nfcOn}
              className={nfcFailed ? 'gear-nfc-failed' : undefined}
              onClick={() => {
                const on = !nfcOn
                setNfcFailed(false)
                setNfcOn(on)
                setNfcSearchWanted(on)
              }}
            />
          )}
        </div>
        <div className="gear-chips" role="group" aria-label="Sortierung und Filter">
          <Menu
            label="Sortierung"
            items={(Object.keys(sortLabel) as GearSort[]).map((value) => ({
              key: value,
              label: sortLabel[value],
              selected: sort === value,
              onSelect: () => {
                setSort(value)
                rememberSort(value)
              },
            }))}
            trigger={(props) => (
              <MenuChip {...props} label={sortLabel[sort]} selected={sort !== 'due'} prefix="Sortierung" icon="swap-vert" />
            )}
          />
          <Chip
            variant="filter"
            label="Überfällig"
            icon="warning"
            selected={filters.due === 'overdue'}
            onClick={() => toggleDue('overdue')}
          />
          <Chip
            variant="filter"
            label={dueDays === DUE_SOON_DAYS ? 'Bald fällig' : `In ${dueDays} T. fällig`}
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
              <MenuChip {...props} label={statusLabel[filters.status]} selected={filters.status !== 'active'} prefix="Status" />
            )}
          />
          <Menu
            label="Materialtyp"
            items={[
              { key: 'all', label: 'Alle Typen', selected: filters.typeId === null, onSelect: () => update({ typeId: null }) },
              ...(types ?? []).map((t) => ({
                key: String(t.id),
                label: t.name,
                selected: filters.typeId === t.id,
                onSelect: () => update({ typeId: t.id }),
              })),
            ]}
            trigger={(props) => (
              <MenuChip {...props} label={typeName ?? 'Alle Typen'} selected={filters.typeId !== null} prefix="Materialtyp" />
            )}
          />
          {(collections?.length || filters.collection !== null) && (
            <Menu
              label="Sammlung"
              items={[
                {
                  key: 'all',
                  label: 'Alle Sammlungen',
                  selected: filters.collection === null,
                  onSelect: () => update({ collection: null }),
                },
                ...(collections ?? []).map((c) => ({
                  key: String(c.id),
                  label: c.name,
                  selected: filters.collection === c.id,
                  onSelect: () => update({ collection: c.id }),
                })),
                {
                  key: 'none',
                  label: 'Ohne Sammlung',
                  selected: filters.collection === 'none',
                  onSelect: () => update({ collection: 'none' }),
                },
              ]}
              trigger={(props) => (
                <MenuChip
                  {...props}
                  label={collectionName ?? 'Alle Sammlungen'}
                  selected={filters.collection !== null}
                  prefix="Sammlung"
                />
              )}
            />
          )}
          {filtered && (
            <Chip variant="assist" label="Zurücksetzen" icon="close" onClick={() => setFilters(defaultFilters)} />
          )}
        </div>
      </div>

      {failed && items !== null && (
        <Notice variant="error">
          Nicht aktualisiert.{' '}
          <button type="button" className="gear-inline-action" onClick={() => setVersion((v) => v + 1)}>
            Erneut versuchen
          </button>
        </Notice>
      )}

      {items === null && failed && (
        <EmptyState
          icon="error"
          title="Laden fehlgeschlagen"
          action={
            <Button variant="tonal" icon="refresh" onClick={() => setVersion((v) => v + 1)}>
              Erneut versuchen
            </Button>
          }
        />
      )}

      {items === null && !failed && <GearListSkeleton />}

      {items?.length === 0 && !searching && (
        <NoGear
          filters={filters}
          query={q}
          filtered={filtered}
          canEdit={canEdit}
          onReset={() => setFilters(defaultFilters)}
          onCreate={(tag) => setCreating(tag)}
          importHref={link(path('/import'))}
        />
      )}

      {items && items.length > 0 && (
        <ul
          className={searching ? 'gear-lines is-stale' : 'gear-lines'}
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
              checked={picked ? picked.has(m.id) : undefined}
              onToggle={() => toggle(m)}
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

      {picked && (
        <div className="gear-pick-bar" role="toolbar" aria-label="Auswahl">
          <IconButton icon="close" label="Auswahl beenden" onClick={() => setPicked(null)} />
          <span className="gear-pick-count" aria-live="polite">
            {picked.size}
            <span className="visually-hidden"> ausgewählt</span>
          </span>
          {(collections?.length ?? 0) > 0 && (
            <Menu
              label="In Sammlung"
              align="end"
              items={[
                { heading: 'In Sammlung' },
                ...(collections ?? []).map((c) => ({
                  key: String(c.id),
                  label: c.name,
                  onSelect: () => {
                    setMoveError(null)
                    setMoveTo({ id: c.id, name: c.name })
                  },
                })),
                'divider' as const,
                {
                  key: 'none',
                  label: 'Aus der Sammlung nehmen',
                  onSelect: () => {
                    setMoveError(null)
                    setMoveTo({ id: 0, name: '' })
                  },
                },
              ]}
              trigger={(props) => (
                <Button variant="tonal" icon="library-add" disabled={picked.size === 0} {...props}>
                  Sammlung
                </Button>
              )}
            />
          )}
          <Button icon="edit-note" disabled={picked.size === 0} onClick={editPicked}>
            Ändern
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={moveTo !== null}
        title={
          moveTo?.id === 0
            ? `${pieces(pickedList.length)} aus der Sammlung nehmen?`
            : `${pieces(pickedList.length)} in „${moveTo?.name ?? ''}“?`
        }
        confirmLabel={moveTo?.id === 0 ? 'Herausnehmen' : 'Zuordnen'}
        busy={moving}
        error={moveError}
        onConfirm={() => void move()}
        onCancel={() => setMoveTo(null)}
      >
        {moveTo?.id === 0
          ? 'Die Teile bleiben erhalten, nur ohne Sammlung.'
          : elsewhere > 0
            ? `${elsewhere} davon ${elsewhere === 1 ? 'ist' : 'sind'} bisher in einer anderen Sammlung und ${elsewhere === 1 ? 'wechselt' : 'wechseln'}. Ein Teil ist immer nur in einer Sammlung.`
            : `Sie kommen in die Sammlung „${moveTo?.name ?? ''}“.`}
      </ConfirmDialog>

      {scanning &&
        createPortal(
          <ScanDialog
            onResult={(tag) => {
              setScanning(false)
              runNow(tag)
            }}
            onClose={() => setScanning(false)}
          />,
          document.body,
        )}

      {creating !== null && types && (
        <MaterialForm
          types={types}
          material={null}
          initialTag={creating}
          initialCollectionId={typeof filters.collection === 'number' ? filters.collection : undefined}
          sound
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
  /** Icon in front of the label, e.g. for the sort chip. */
  icon?: IconName
  label: string
  /** What the chip filters, for screen readers. */
  prefix: string
  selected: boolean
}

/** A filter chip that opens a menu of choices. */
function MenuChip({ label, prefix, selected, icon, ...trigger }: MenuChipProps) {
  return (
    <button
      type="button"
      className={selected ? 'chip chip-filter is-selected gear-menu-chip' : 'chip chip-filter gear-menu-chip'}
      {...trigger}
    >
      {icon && <Icon name={icon} size={18} />}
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
  /** While picking: whether the piece is ticked. Absent otherwise. */
  checked?: boolean
  onToggle: () => void
}

/**
 * One piece of gear: status icon, name, and status word · type · collection
 * · tag · last inspection. While picking, a tick box takes the place of the
 * icon and a tap ticks the piece instead of opening it.
 */
function GearRow({ material, type, href, selected, checked, onToggle }: GearRowProps) {
  const status = gearStatus(material, type)
  const picking = checked !== undefined
  return (
    <GearLine
      href={picking ? undefined : href}
      onClick={picking ? onToggle : undefined}
      checked={checked}
      selected={!picking && selected}
      mark={picking ? <CheckMark checked={checked} /> : <StateMark state={status.state} />}
      title={materialName(material)}
      sub={joinParts(
        <StateWord key="s" tone={stateLook[status.state].tone}>
          {statusWord(status, Boolean(material.last_check_date))}
        </StateWord>,
        material.material_type_name,
        material.collection_name,
        material.alt_name && material.tag_id && <span className="gear-mono">{material.tag_id}</span>,
        material.last_check_date && formatDay(material.last_check_date),
      )}
    />
  )
}

function GearListSkeleton() {
  return (
    <ul className="gear-lines" aria-busy="true" aria-label="Material wird geladen">
      {Array.from({ length: 6 }, (_, i) => (
        <li key={i} className="gear-line">
          <span className="gear-line-main">
            <span className="gear-line-mark">
              <Skeleton shape="circle" width={20} height={20} />
            </span>
            <span className="gear-line-title">
              <Skeleton width="55%" />
            </span>
            <span className="gear-line-sub">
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
  /** Opens the form for new gear, with this tag ID. */
  onCreate: (tag: string) => void
  importHref: string
}

/** The empty list in one line and one button: nothing yet, nothing due, or nothing matching. */
function NoGear({ filters, query, filtered, canEdit, onReset, onCreate, importHref }: NoGearProps) {
  if (!filtered) {
    return (
      <EmptyState
        icon="inventory"
        title="Noch kein Material"
        action={
          canEdit && (
            <div className="actions gear-center">
              <Button icon="add" onClick={() => onCreate('')}>
                Neues Material
              </Button>
              <Button variant="text" icon="upload-file" href={importHref}>
                Importieren
              </Button>
            </div>
          )
        }
      />
    )
  }

  if (filters.due !== null && !query && filters.typeId === null && filters.collection === null) {
    return (
      <EmptyState
        icon="task-alt"
        title={filters.due === 'overdue' ? 'Nichts überfällig' : 'Nichts bald fällig'}
        action={
          <Button variant="tonal" onClick={onReset}>
            Alles anzeigen
          </Button>
        }
      />
    )
  }

  const asTag = canEdit && looksLikeTag(query)
  return (
    <EmptyState
      icon="search"
      title={query ? `Kein Treffer für „${query}“` : 'Kein Treffer'}
      action={
        asTag ? (
          <Button icon="add" onClick={() => onCreate(query)}>
            Als neues Material anlegen
          </Button>
        ) : (
          <Button variant="tonal" icon="close" onClick={onReset}>
            Filter zurücksetzen
          </Button>
        )
      }
    />
  )
}

/** Shown beside the list on wide screens while no piece is selected. */
export function GearListPlaceholder() {
  return (
    <div className="gear-placeholder">
      <EmptyState icon="inventory" title="Teil auswählen oder scannen" />
    </div>
  )
}
