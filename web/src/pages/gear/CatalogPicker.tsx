import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { listCatalog } from '../../api'
import { categoryLabel } from '../../format'
import type { CatalogEntry, GearCategory } from '../../types'
import {
  Button,
  Chip,
  EmptyState,
  Icon,
  LoadingIndicator,
  Modal,
  SelectField,
  TextField,
  type SelectOption,
} from '../../ui'
import { LoadFailed } from './bits'
import { CategoryIcon } from './CategoryIcon'

const ALL = 'all'
/** Rows rendered at first and added each time the end of the list comes into view. */
const STEP = 60

const count = new Intl.NumberFormat('de-DE')

export interface CatalogPickerProps {
  onClose: () => void
  onPick: (entry: CatalogEntry) => void
  /** Starts with an own type instead. Left out when picking for an existing type. */
  onOwn?: () => void
  /** What the search starts with. */
  initialQuery?: string
}

interface Group {
  manufacturer: string
  entries: CatalogEntry[]
}

/**
 * Finds a product in the public catalog (well over a thousand entries):
 * search across manufacturer, model, part number and standards, narrow by
 * category and manufacturer, grouped by manufacturer and rendered in steps.
 */
export function CatalogPicker({ onClose, onPick, onOwn, initialQuery = '' }: CatalogPickerProps) {
  const [entries, setEntries] = useState<CatalogEntry[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [query, setQuery] = useState(initialQuery)
  const [manufacturer, setManufacturer] = useState(ALL)
  const [category, setCategory] = useState<GearCategory | typeof ALL>(ALL)
  const filterKey = `${query}|${manufacturer}|${category}`
  const [limit, setLimit] = useState({ key: filterKey, value: STEP })
  const shownLimit = limit.key === filterKey ? limit.value : STEP

  const rootRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    listCatalog()
      .then((list) => {
        if (cancelled) return
        setEntries(
          [...list].sort(
            (a, b) =>
              a.manufacturer.localeCompare(b.manufacturer, 'de') || a.model.localeCompare(b.model, 'de'),
          ),
        )
        setFailed(false)
      })
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [attempt])

  const manufacturers = useMemo<SelectOption<string>[]>(() => {
    const counts = new Map<string, number>()
    for (const e of entries ?? []) {
      if (category === ALL || e.category === category) {
        counts.set(e.manufacturer, (counts.get(e.manufacturer) ?? 0) + 1)
      }
    }
    return [
      { value: ALL, label: 'Alle Hersteller' },
      ...[...counts].map(([name, n]) => ({ value: name, label: `${name} (${n})` })),
    ]
  }, [entries, category])

  const categories = useMemo(() => {
    const counts = new Map<GearCategory, number>()
    for (const e of entries ?? []) {
      if (manufacturer === ALL || e.manufacturer === manufacturer) {
        counts.set(e.category, (counts.get(e.category) ?? 0) + 1)
      }
    }
    return (Object.keys(categoryLabel) as GearCategory[])
      .filter((c) => counts.has(c))
      .map((c) => ({ value: c, label: categoryLabel[c], count: counts.get(c) ?? 0 }))
  }, [entries, manufacturer])

  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return (entries ?? []).filter((e) => {
      if (manufacturer !== ALL && e.manufacturer !== manufacturer) return false
      if (category !== ALL && e.category !== category) return false
      if (words.length === 0) return true
      const text =
        `${e.manufacturer} ${e.model} ${e.part_number} ${categoryLabel[e.category]} ${e.standards.join(' ')}`.toLowerCase()
      return words.every((w) => text.includes(w))
    })
  }, [entries, query, manufacturer, category])

  const groups = useMemo<Group[]>(() => {
    const result: Group[] = []
    for (const entry of matches.slice(0, shownLimit)) {
      const last = result.at(-1)
      if (last?.manufacturer === entry.manufacturer) last.entries.push(entry)
      else result.push({ manufacturer: entry.manufacturer, entries: [entry] })
    }
    return result
  }, [matches, shownLimit])

  // Render more once the end of the rendered rows scrolls into view.
  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setLimit((current) => ({
            key: filterKey,
            value: (current.key === filterKey ? current.value : STEP) + STEP,
          }))
        }
      },
      { rootMargin: '400px 0px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [filterKey, shownLimit, matches.length])

  // The group headings stick below the search head, whose height varies.
  useLayoutEffect(() => {
    const head = headRef.current
    const root = rootRef.current
    if (!head || !root) return
    const observer = new ResizeObserver(() => {
      root.style.setProperty('--catalog-head-height', `${head.offsetHeight - 4}px`)
    })
    observer.observe(head)
    return () => observer.disconnect()
  }, [])

  const filtered = query !== '' || manufacturer !== ALL || category !== ALL

  return (
    <Modal open wide title="Typ aus dem Katalog" onClose={onClose}>
      <div className="catalog" ref={rootRef}>
        <div className="catalog-head" ref={headRef}>
          <TextField
            label="Katalog durchsuchen"
            hideLabel
            type="search"
            icon="search"
            placeholder="Hersteller, Modell, Artikelnummer oder Norm"
            value={query}
            onChange={setQuery}
            enterKeyHint="search"
          />
          <div className="catalog-scroller" role="group" aria-label="Kategorie">
            <Chip
              variant="filter"
              label="Alle Kategorien"
              selected={category === ALL}
              onClick={() => setCategory(ALL)}
            />
            {categories.map((c) => (
              <Chip
                key={c.value}
                variant="filter"
                label={`${c.label} ${c.count}`}
                selected={category === c.value}
                onClick={() => setCategory(category === c.value ? ALL : c.value)}
              />
            ))}
          </div>
          <SelectField
            label="Hersteller"
            hideLabel
            options={manufacturers}
            value={manufacturer}
            onChange={setManufacturer}
          />
          {entries && (
            <p className="catalog-count" aria-live="polite">
              {matches.length === entries.length
                ? `${count.format(entries.length)} Produkte`
                : `${count.format(matches.length)} von ${count.format(entries.length)} Produkten`}
            </p>
          )}
        </div>

        {failed && (
          <LoadFailed onRetry={() => setAttempt((a) => a + 1)} />
        )}
        {entries === null && !failed && (
          <div className="page-loading">
            <LoadingIndicator label="Katalog wird geladen" />
          </div>
        )}

        {entries && matches.length === 0 && (
          <EmptyState
            icon="search"
            title="Kein Produkt gefunden"
            action={
              <div className="actions gear-center">
                {filtered && (
                  <Button
                    variant="tonal"
                    onClick={() => {
                      setQuery('')
                      setManufacturer(ALL)
                      setCategory(ALL)
                    }}
                  >
                    Filter zurücksetzen
                  </Button>
                )}
                {onOwn && (
                  <Button variant="text" icon="add" onClick={onOwn}>
                    Eigenen Typ anlegen
                  </Button>
                )}
              </div>
            }
          />
        )}

        {groups.map((group) => (
          <section key={group.manufacturer} aria-label={group.manufacturer}>
            <h3 className="catalog-group-title">{group.manufacturer}</h3>
            <ul className="catalog-group">
              {group.entries.map((entry) => (
                <li key={entry.key}>
                  <button type="button" className="catalog-entry" onClick={() => onPick(entry)}>
                    <CategoryIcon category={entry.category} className="catalog-entry-mark" />
                    <span className="catalog-entry-text">
                      <span className="catalog-entry-model">{entry.model}</span>
                      <span className="catalog-entry-meta">{describeEntry(entry)}</span>
                    </span>
                    <Icon name="chevron-right" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}

        {matches.length > shownLimit && (
          <div className="catalog-sentinel" ref={sentinelRef}>
            <Button
              variant="text"
              onClick={() => setLimit({ key: filterKey, value: shownLimit + STEP })}
            >
              Weitere anzeigen
            </Button>
          </div>
        )}

        {onOwn && entries && matches.length > 0 && matches.length <= shownLimit && (
          <div className="catalog-sentinel">
            <Button variant="text" icon="add" onClick={onOwn}>
              Nicht dabei? Eigenen Typ anlegen
            </Button>
          </div>
        )}
      </div>
    </Modal>
  )
}

function describeEntry(entry: CatalogEntry): string {
  const parts: string[] = [categoryLabel[entry.category]]
  if (entry.part_number) parts.push(entry.part_number)
  if (entry.standards.length > 0) parts.push(entry.standards.join(', '))
  if (entry.check_interval_months) {
    parts.push(
      entry.check_interval_months === 12
        ? 'jährlich prüfen'
        : `alle ${entry.check_interval_months} Monate prüfen`,
    )
  }
  return parts.join(' · ')
}
