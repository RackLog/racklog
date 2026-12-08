import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { ApiError, DEFAULT_REPORT_COLUMNS, exportPdf, getStatistics, type ReportColumn } from '../../api'
import { checkResultLabel, formatDate, REPAIR_LABEL, today } from '../../format'
import { useCollections, useDebounced } from '../../hooks'
import type { Statistics } from '../../types'
import { link } from '../../route'
import { useSession } from '../../session'
import {
  Button,
  Checkbox,
  Chip,
  EmptyState,
  Icon,
  Menu,
  Modal,
  Notice,
  PageHeader,
  Skeleton,
  TextField,
  useSnackbar,
} from '../../ui'
import { GearLine, LoadFailed, StateWord } from './bits'
import { joinParts } from './joinParts'
import { ReportRepairs } from './ReportRepairs'
import { SignOffDialog } from './SignOffDialog'
import { SignOffList } from './SignOffList'
import { formatDateTime } from './util'
import './gear.css'

/** Offers a file to the browser as a download. */
function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

const isoDay = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

interface Range {
  start: string
  end: string
}

type PresetKey = 'today' | 'thirty-days' | 'three-months' | 'year' | 'last-year' | 'twelve-months'

function presetRange(key: PresetKey): Range {
  const now = new Date()
  const year = now.getFullYear()
  switch (key) {
    case 'today':
      return { start: today(), end: today() }
    case 'thirty-days': {
      // 30 days including today.
      const start = new Date(now)
      start.setDate(start.getDate() - 29)
      return { start: isoDay(start), end: today() }
    }
    case 'three-months': {
      const start = new Date(now)
      start.setMonth(start.getMonth() - 3)
      start.setDate(start.getDate() + 1)
      return { start: isoDay(start), end: today() }
    }
    case 'year':
      return { start: `${year}-01-01`, end: today() }
    case 'last-year':
      return { start: `${year - 1}-01-01`, end: `${year - 1}-12-31` }
    case 'twelve-months': {
      const start = new Date(now)
      start.setFullYear(year - 1)
      start.setDate(start.getDate() + 1)
      return { start: isoDay(start), end: today() }
    }
  }
}

// Shortest first: what was inspected recently is what people look for most.
const presets: { key: PresetKey; label: string }[] = [
  { key: 'today', label: 'Heute' },
  { key: 'thirty-days', label: 'Letzte 30 Tage' },
  { key: 'three-months', label: 'Letzte 3 Monate' },
  { key: 'year', label: 'Dieses Jahr' },
  { key: 'last-year', label: 'Letztes Jahr' },
  { key: 'twelve-months', label: 'Letzte 12 Monate' },
]

/**
 * From the organization's first inspection until today, or null before that
 * is known. The first day is a UTC day; it never lies after today here.
 */
function wholeRange(firstCheck: string | null | undefined): Range | null {
  if (!firstCheck) return null
  const end = today()
  return { start: firstCheck < end ? firstCheck : end, end }
}

/** Names the parts as German lists them: "a, b und c". */
function listing(parts: string[]): string {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} und ${parts[parts.length - 1]}`
}

const SHOWN_ROWS = 30

/** The parts of the page, and of the PDF, that can be switched off. */
interface Shown {
  /** The table by material type. */
  types: boolean
  /** The gear that was not inspected in the range. */
  open: boolean
  /** The gear repaired in the range. */
  repairs: boolean
  /** The single inspections. */
  checks: boolean
}

const SHOWN_KEY = 'racklog.report.shown'
const everything: Shown = { types: true, open: true, repairs: true, checks: true }

// Remembered on this device; the page works without it.
function storedShown(): Shown {
  try {
    const stored = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? 'null') as Partial<Shown> | null
    if (!stored) return everything
    // A part the stored choice does not know yet is on.
    const shown = {
      types: stored.types !== false,
      open: stored.open !== false,
      repairs: stored.repairs !== false,
      checks: stored.checks !== false,
    }
    return shown.types || shown.open || shown.repairs || shown.checks ? shown : everything
  } catch {
    return everything
  }
}

const shownLabels: { key: keyof Shown; label: string }[] = [
  { key: 'types', label: 'Nach Typ' },
  { key: 'open', label: 'Offene Teile' },
  { key: 'repairs', label: 'Instandsetzungen' },
  { key: 'checks', label: 'Prüfungen' },
]

/** How the PDF shows what it contains. */
interface PdfChoice {
  /** At least one, in the order of the table. */
  columns: ReportColumn[]
  /** The notes and replaced parts below the inspections. */
  notes: boolean
  /** The sign-offs of the inspections, else empty fields to sign by hand. */
  signature: boolean
}

const PDF_KEY = 'racklog.report.pdf'
const pdfDefault: PdfChoice = { columns: DEFAULT_REPORT_COLUMNS, notes: true, signature: true }

const pdfColumns: { key: ReportColumn; label: string }[] = [
  { key: 'tag', label: 'Tag-ID' },
  { key: 'name', label: 'Name' },
  { key: 'type', label: 'Typ' },
  { key: 'date', label: 'Datum' },
  { key: 'result', label: 'Ergebnis' },
  { key: 'inspector', label: 'Prüfer/in' },
]

const sameColumns = (a: ReportColumn[], b: ReportColumn[]): boolean =>
  a.length === b.length && a.every((key, i) => key === b[i])

// Remembered on this device, like the parts of the page.
function storedPdf(): PdfChoice {
  try {
    const stored = JSON.parse(localStorage.getItem(PDF_KEY) ?? 'null') as Partial<PdfChoice> | null
    if (!stored) return pdfDefault
    const chosen = Array.isArray(stored.columns) ? stored.columns : []
    const columns = pdfColumns.map((c) => c.key).filter((key) => chosen.includes(key))
    return {
      columns: columns.length > 0 ? columns : pdfDefault.columns,
      notes: stored.notes !== false,
      signature: stored.signature !== false,
    }
  } catch {
    return pdfDefault
  }
}

/** What the PDF does other than by default, as the end of a sentence; '' for nothing. */
function pdfChanges(choice: PdfChoice): string {
  const changes: string[] = []
  if (!sameColumns(choice.columns, pdfDefault.columns)) {
    changes.push(`Spalten: ${listing(pdfColumns.filter((c) => choice.columns.includes(c.key)).map((c) => c.label))}`)
  }
  if (!choice.notes) changes.push('ohne Notizen')
  if (!choice.signature) changes.push('ohne Unterschrift')
  const text = changes.join(', ')
  return text && `${text[0].toUpperCase()}${text.slice(1)}.`
}

interface TypeRow {
  id: number
  name: string
  passed: number
  discarded: number
  open: number
}

const sum = (rows: TypeRow[], key: 'passed' | 'discarded' | 'open'): number =>
  rows.reduce((total, row) => total + row[key], 0)

/**
 * An inspection round in a date range: what was inspected and what is still
 * open, by material type and piece by piece, and the PDF inspection report.
 * The chosen types and parts apply to the page and to the PDF.
 */
export function Reports() {
  const snackbar = useSnackbar()
  const { path, can } = useSession()
  const [range, setRange] = useState<Range>(() => presetRange('thirty-days'))
  const [title, setTitle] = useState('PSA-Prüfbericht')
  const [stats, setStats] = useState<{ key: string; data: Statistics } | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [pdfError, setPdfError] = useState<string | null>(null)
  const [signOffOpen, setSignOffOpen] = useState(false)
  // Bumped when the dialog prepared or signed one, so the list reloads.
  const [signOffs, setSignOffs] = useState(0)
  const [allChecks, setAllChecks] = useState(false)
  const [allOpen, setAllOpen] = useState(false)
  const [chosenTypes, setChosenTypes] = useState<number[]>([])
  const [typeDialog, setTypeDialog] = useState(false)
  const [shown, setShown] = useState<Shown>(storedShown)
  const [pdfChoice, setPdfChoice] = useState<PdfChoice>(storedPdf)
  const [pdfDialog, setPdfDialog] = useState(false)
  const collections = useCollections()
  // The collection the PDF is limited to; null for all gear.
  const [collectionId, setCollectionId] = useState<number | null>(null)
  const collectionName = collections?.find((c) => c.id === collectionId)?.name

  // Typing a date fires a change per digit; wait until it settles.
  const settled = useDebounced(range, 400)
  const valid = Boolean(settled.start && settled.end && settled.start <= settled.end)
  const key = `${settled.start}|${settled.end}`
  // Known from the last statistics loaded, whatever their range.
  const whole = wholeRange(stats?.data.first_check_date)
  const preset = presets.find((p) => {
    const r = presetRange(p.key)
    return r.start === range.start && r.end === range.end
  })?.key
  const isWhole = whole !== null && whole.start === range.start && whole.end === range.end

  useEffect(() => {
    if (!valid) return
    let cancelled = false
    getStatistics(settled.start, settled.end)
      .then((data) => {
        if (cancelled) return
        setStats({ key, data })
        setFailed(false)
      })
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [settled.start, settled.end, key, valid, attempt])

  function choosePdf(change: Partial<PdfChoice>) {
    const next = { ...pdfChoice, ...change }
    setPdfChoice(next)
    try {
      localStorage.setItem(PDF_KEY, JSON.stringify(next))
    } catch {
      // Storage is unavailable; the choice lasts until the page is left.
    }
  }

  function toggleShown(part: keyof Shown) {
    const next = { ...shown, [part]: !shown[part] }
    // An empty page helps nobody: the last part stays on.
    if (!next.types && !next.open && !next.repairs && !next.checks) return
    setShown(next)
    try {
      localStorage.setItem(SHOWN_KEY, JSON.stringify(next))
    } catch {
      // Storage is unavailable; the choice lasts until the page is left.
    }
  }

  const data = stats?.data ?? null
  const loading = valid && stats?.key !== key && !failed

  // Every type with inspected or open gear in the range, by name.
  const allRows = useMemo(() => {
    const rows = new Map<number, TypeRow>()
    const row = (id: number, name: string): TypeRow => {
      let found = rows.get(id)
      if (!found) rows.set(id, (found = { id, name, passed: 0, discarded: 0, open: 0 }))
      return found
    }
    for (const s of data?.summary ?? []) {
      const r = row(s.material_type_id, s.material_type)
      r.passed += s.passed_count
      r.discarded += s.discarded_count
    }
    for (const m of data?.open ?? []) row(m.material_type_id, m.material_type).open++
    return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'))
  }, [data])

  // A chosen type that has nothing in this range does not narrow anything.
  const typeIds = useMemo(
    () => chosenTypes.filter((id) => allRows.some((row) => row.id === id)),
    [chosenTypes, allRows],
  )
  const wanted = useMemo(() => (typeIds.length > 0 ? new Set(typeIds) : null), [typeIds])
  const rows = useMemo(() => (wanted ? allRows.filter((row) => wanted.has(row.id)) : allRows), [allRows, wanted])
  const totals = useMemo(() => {
    const passed = sum(rows, 'passed')
    const discarded = sum(rows, 'discarded')
    return { passed, discarded, checked: passed + discarded, open: sum(rows, 'open') }
  }, [rows])
  const checks = useMemo(
    () =>
      (data?.detailed ?? [])
        .filter((check) => !wanted || wanted.has(check.material_type_id))
        .sort((a, b) => b.check_date.localeCompare(a.check_date)),
    [data, wanted],
  )
  const open = useMemo(
    () => (data?.open ?? []).filter((m) => !wanted || wanted.has(m.material_type_id)),
    [data, wanted],
  )
  const repairs = useMemo(
    () => (data?.repairs ?? []).filter((r) => !wanted || wanted.has(r.material_type_id)),
    [data, wanted],
  )
  const shownChecks = allChecks ? checks : checks.slice(0, SHOWN_ROWS)
  const shownOpen = allOpen ? open : open.slice(0, SHOWN_ROWS)
  const rangeLabel = `${formatDate(range.start)} bis ${formatDate(range.end)}`
  const typeLabel =
    typeIds.length === 0
      ? 'Alle Typen'
      : typeIds.length === 1
        ? (allRows.find((row) => row.id === typeIds[0])?.name ?? '1 Typ')
        : `${typeIds.length} Typen`

  // The PDF holds the lists that are shown; the table by type is not in it.
  const pdfOpen = shown.open
  const pdfRepairs = shown.repairs
  const pdfChecked = shown.checks || (!pdfOpen && !pdfRepairs)
  const pdfContent = listing(
    [pdfChecked && 'Prüfungen', pdfOpen && 'offene Teile', pdfRepairs && 'Instandsetzungen'].filter(
      (part): part is string => Boolean(part),
    ),
  )

  async function pdf(event: FormEvent) {
    event.preventDefault()
    setPdfBusy(true)
    setPdfError(null)
    try {
      const name = title.trim() || 'PSA-Prüfbericht'
      const blob = await exportPdf(range.start, range.end, name, {
        typeIds,
        collectionIds: collectionId !== null ? [collectionId] : undefined,
        checked: pdfChecked,
        open: pdfOpen,
        repairs: pdfRepairs,
        columns: sameColumns(pdfChoice.columns, pdfDefault.columns) ? undefined : pdfChoice.columns,
        notes: pdfChoice.notes,
        signature: pdfChoice.signature,
      })
      download(blob, `${name.replaceAll(/\s+/g, '-')}.pdf`)
      snackbar.show('PDF-Bericht heruntergeladen.')
    } catch (err) {
      setPdfError(
        err instanceof ApiError && err.status === 404 ? 'Nichts im Zeitraum für diese Auswahl.' : 'PDF nicht erstellt.',
      )
    } finally {
      setPdfBusy(false)
    }
  }

  /** Narrows to one type from its table row; the same row again shows all. */
  const pickType = (id: number) => setChosenTypes(typeIds.length === 1 && typeIds[0] === id ? [] : [id])

  return (
    <>
      <PageHeader title="Auswertung" />

      <div className="gear-panel stack gear-tight">
        <div className="gear-chips" role="group" aria-label="Zeitraum">
          {presets.map((p) => (
            <Chip
              key={p.key}
              variant="filter"
              label={p.label}
              selected={preset === p.key}
              onClick={() => setRange(presetRange(p.key))}
            />
          ))}
          {/* Over the years, a piece repaired again and again stands out. */}
          <Chip
            variant="filter"
            label="Gesamt"
            selected={isWhole}
            disabled={whole === null}
            onClick={() => whole && setRange(whole)}
          />
        </div>
        <div className="gear-pair">
          <TextField
            label="Von"
            type="date"
            max={range.end || today()}
            value={range.start}
            onChange={(start) => setRange((r) => ({ ...r, start }))}
            required
          />
          <TextField
            label="Bis"
            type="date"
            min={range.start}
            max={today()}
            value={range.end}
            onChange={(end) => setRange((r) => ({ ...r, end }))}
            required
          />
        </div>
        {range.start && range.end && range.start > range.end && (
          <Notice variant="warning">Start liegt nach dem Ende.</Notice>
        )}
        <div className="gear-chips report-choice" role="group" aria-label="Auswahl für Seite und PDF">
          <button
            type="button"
            className={typeIds.length > 0 ? 'chip chip-filter is-selected gear-menu-chip' : 'chip chip-filter gear-menu-chip'}
            aria-haspopup="dialog"
            disabled={allRows.length === 0}
            onClick={() => setTypeDialog(true)}
          >
            <Icon name="category" size={18} />
            <span>
              <span className="visually-hidden">Materialtyp: </span>
              {typeLabel}
            </span>
            <Icon name="expand-more" size={18} />
          </button>
          {(collections?.length ?? 0) > 0 && (
            <Menu
              label="Sammlung"
              items={[
                {
                  key: 'all',
                  label: 'Alle Sammlungen',
                  selected: collectionId === null,
                  onSelect: () => setCollectionId(null),
                },
                ...(collections ?? []).map((c) => ({
                  key: String(c.id),
                  label: c.name,
                  selected: collectionId === c.id,
                  onSelect: () => setCollectionId(c.id),
                })),
              ]}
              trigger={(props) => (
                <button
                  type="button"
                  className={
                    collectionName ? 'chip chip-filter is-selected gear-menu-chip' : 'chip chip-filter gear-menu-chip'
                  }
                  {...props}
                >
                  <Icon name="widgets" size={18} />
                  <span>
                    <span className="visually-hidden">Sammlung im PDF: </span>
                    {collectionName ?? 'Alle Sammlungen'}
                  </span>
                  <Icon name="expand-more" size={18} />
                </button>
              )}
            />
          )}
          {shownLabels.map((part) => (
            <Chip
              key={part.key}
              variant="filter"
              label={part.label}
              selected={shown[part.key]}
              onClick={() => toggleShown(part.key)}
            />
          ))}
        </div>
        <form className="gear-field-with-action signoff-report-actions" onSubmit={pdf}>
          <TextField label="Titel des PDF-Berichts" value={title} onChange={setTitle} maxLength={80} />
          <Button
            type="submit"
            icon="download"
            busy={pdfBusy}
            disabled={!range.start || !range.end || range.start > range.end}
          >
            PDF
          </Button>
          {can('inspector') && (
            <Button
              variant="tonal"
              icon="verified"
              className="signoff-report-button"
              aria-haspopup="dialog"
              disabled={!range.start || !range.end || range.start > range.end}
              onClick={() => setSignOffOpen(true)}
            >
              Abnahme
            </Button>
          )}
        </form>
        <div className="report-pdf-line">
          <p className="report-pdf-note">
            Im PDF: {pdfContent}, {typeIds.length === 0 ? 'alle Typen' : typeLabel}
            {collectionName && `, nur Sammlung „${collectionName}“`}.{pdfChanges(pdfChoice) && ` ${pdfChanges(pdfChoice)}`}
          </p>
          <Button variant="text" size="sm" icon="tune" aria-haspopup="dialog" onClick={() => setPdfDialog(true)}>
            PDF-Optionen
          </Button>
        </div>
        {pdfError && <Notice variant="error">{pdfError}</Notice>}
      </div>

      <Modal
        open={typeDialog}
        title="Materialtypen"
        onClose={() => setTypeDialog(false)}
        footer={
          <>
            <Button variant="text" disabled={typeIds.length === 0} onClick={() => setChosenTypes([])}>
              Alle Typen
            </Button>
            <Button onClick={() => setTypeDialog(false)}>Fertig</Button>
          </>
        }
      >
        <ul className="report-type-choice">
          {allRows.map((row) => (
            <li key={row.id}>
              <Checkbox
                label={row.name}
                checked={typeIds.includes(row.id)}
                onChange={(checked) =>
                  setChosenTypes(checked ? [...typeIds, row.id] : typeIds.filter((id) => id !== row.id))
                }
              />
              <span className={row.open > 0 ? 'report-type-open gear-ink-warning' : 'report-type-open'}>
                {row.open > 0 ? `${row.open} offen` : 'fertig'}
              </span>
            </li>
          ))}
        </ul>
      </Modal>

      <Modal
        open={pdfDialog}
        title="PDF-Optionen"
        onClose={() => setPdfDialog(false)}
        footer={
          <>
            <Button
              variant="text"
              disabled={
                sameColumns(pdfChoice.columns, pdfDefault.columns) && pdfChoice.notes && pdfChoice.signature
              }
              onClick={() => choosePdf(pdfDefault)}
            >
              Standard
            </Button>
            <Button onClick={() => setPdfDialog(false)}>Fertig</Button>
          </>
        }
      >
        <div className="stack">
          <fieldset className="report-pdf-columns">
            <legend className="field-label">Spalten der Prüfungen</legend>
            {pdfColumns.map((column) => {
              const checked = pdfChoice.columns.includes(column.key)
              return (
                <Checkbox
                  key={column.key}
                  label={column.label}
                  checked={checked}
                  // The table keeps at least one column.
                  disabled={checked && pdfChoice.columns.length === 1}
                  onChange={(on) =>
                    choosePdf({
                      columns: pdfColumns
                        .map((c) => c.key)
                        .filter((key) => (key === column.key ? on : pdfChoice.columns.includes(key))),
                    })
                  }
                />
              )
            })}
          </fieldset>
          <p className="field-note">Tag-ID, Name und Typ gelten auch für offene Teile und Instandsetzungen.</p>
          <Checkbox
            label="Notizen der Prüfungen"
            checked={pdfChoice.notes}
            onChange={(notes) => choosePdf({ notes })}
          />
          <div>
            <Checkbox
              label="Unterschrift"
              checked={pdfChoice.signature}
              onChange={(signature) => choosePdf({ signature })}
            />
            <p className="field-note">
              Sind die Prüfungen abgenommen, stehen Name, Qualifikation, Datum und Unterschrift der Abnahme im PDF,
              sonst leere Felder zum Unterschreiben.
            </p>
          </div>
        </div>
      </Modal>

      {signOffOpen && (
        <SignOffDialog
          input={{
            title: title.trim() || 'PSA-Prüfbericht',
            start_date: range.start,
            end_date: range.end,
            type_ids: typeIds,
            collection_ids: collectionId !== null ? [collectionId] : undefined,
          }}
          rangeLabel={rangeLabel}
          typesLabel={typeIds.length === 0 ? 'Alle Typen' : listing(allRows.filter((r) => typeIds.includes(r.id)).map((r) => r.name))}
          collectionLabel={collectionName ?? 'Alle Sammlungen'}
          onClose={() => setSignOffOpen(false)}
          onChanged={() => setSignOffs((v) => v + 1)}
        />
      )}

      {failed && <LoadFailed onRetry={() => setAttempt((a) => a + 1)} />}

      {!failed && data === null && valid && (
        <div className="stack gear-tight" aria-busy="true">
          <Skeleton width="60%" />
          <Skeleton shape="rect" height={160} />
        </div>
      )}

      {data && !failed && (
        <div className={loading ? 'stack is-stale' : 'stack'} aria-busy={loading || undefined}>
          {rows.length === 0 ? (
            <EmptyState icon="calendar-month" title="Keine Prüfungen im Zeitraum" />
          ) : (
            <>
              <p className="gear-numbers" aria-label={`Prüfungen ${rangeLabel}`}>
                <span className="gear-number">
                  <Icon name="fact-check" size={18} className="gear-ink-neutral" />
                  <strong>{totals.checked}</strong> geprüft
                </span>
                <span className="gear-number">
                  <Icon name="check-circle" size={18} filled className="gear-ink-success" />
                  <strong>{totals.passed}</strong> bestanden
                </span>
                <span className="gear-number">
                  <Icon name="cancel" size={18} filled className={totals.discarded > 0 ? 'gear-ink-error' : 'gear-ink-neutral'} />
                  <strong>{totals.discarded}</strong> ausgesondert
                </span>
                <span className="gear-number">
                  <Icon name="pending-actions" size={18} className={totals.open > 0 ? 'gear-ink-warning' : 'gear-ink-neutral'} />
                  <strong>{totals.open}</strong> offen
                </span>
              </p>

              {shown.types && (
                <section className="gear-section" aria-labelledby="report-types-title">
                  <h2 id="report-types-title" className="gear-section-title">
                    Nach Materialtyp
                    <span
                      className="gear-info"
                      title="Pro Teil zählt die letzte Prüfung im Zeitraum. Offen sind aktive Teile ohne Prüfung im Zeitraum."
                    >
                      <Icon
                        name="info"
                        size={18}
                        label="Pro Teil zählt die letzte Prüfung im Zeitraum. Offen sind aktive Teile ohne Prüfung im Zeitraum."
                      />
                    </span>
                  </h2>
                  <div className="report-table-wrap">
                    <table className="report-table">
                      <caption className="visually-hidden">Geprüfte und offene Teile nach Materialtyp, {rangeLabel}</caption>
                      <thead>
                        <tr>
                          <th scope="col">Typ</th>
                          <th scope="col" className="num">
                            <span className="report-long">Bestanden</span>
                            <span className="report-short" aria-hidden="true">
                              Best.
                            </span>
                          </th>
                          <th scope="col" className="num">
                            <span className="report-long">Ausgesondert</span>
                            <span className="report-short" aria-hidden="true">
                              Ausges.
                            </span>
                          </th>
                          <th scope="col" className="num">
                            Offen
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row) => {
                          const all = Math.max(row.passed + row.discarded + row.open, 1)
                          return (
                            <tr key={row.id}>
                              <th scope="row" className="report-type">
                                <button
                                  type="button"
                                  className="report-type-pick"
                                  aria-pressed={typeIds.length === 1 && typeIds[0] === row.id}
                                  title="Nur diesen Typ zeigen"
                                  onClick={() => pickType(row.id)}
                                >
                                  {row.name}
                                </button>
                                {/* What is left of the bar is still open. */}
                                <span className="report-bar" aria-hidden="true">
                                  <span className="report-bar-pass" style={{ width: `${(row.passed / all) * 100}%` }} />
                                  <span className="report-bar-discard" style={{ width: `${(row.discarded / all) * 100}%` }} />
                                </span>
                              </th>
                              <td className="num">{row.passed}</td>
                              <td className="num">{row.discarded}</td>
                              <td className={row.open > 0 ? 'num report-open' : 'num'}>{row.open}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                      <tfoot>
                        <tr>
                          <th scope="row">Summe</th>
                          <td className="num">{totals.passed}</td>
                          <td className="num">{totals.discarded}</td>
                          <td className="num">{totals.open}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </section>
              )}

              {shown.open && (
                <section className="gear-section" aria-labelledby="report-open-title">
                  <h2 id="report-open-title" className="gear-section-title">
                    Noch offen
                    <span className="gear-section-count">{open.length}</span>
                  </h2>
                  {open.length === 0 ? (
                    <p className="report-done">
                      <Icon name="task-alt" size={20} className="gear-ink-success" />
                      Alle aktiven Teile sind im Zeitraum geprüft.
                    </p>
                  ) : (
                    <ul className="gear-lines" aria-label="Aktive Teile ohne Prüfung im Zeitraum">
                      {shownOpen.map((m) => (
                        <GearLine
                          key={m.id}
                          href={link(path(`/material/${m.id}`))}
                          mark={<Icon name="pending-actions" size={20} className="gear-mark gear-ink-warning" />}
                          title={m.alt_name || <span className={m.tag_id ? 'gear-mono' : undefined}>{m.tag_id || 'Ohne Tag'}</span>}
                          sub={joinParts(
                            m.material_type,
                            m.alt_name && m.tag_id ? (
                              <span key="tag" className="gear-mono">
                                {m.tag_id}
                              </span>
                            ) : null,
                            m.last_check_date ? (
                              <span key="last">
                                zuletzt <time dateTime={m.last_check_date}>{formatDate(m.last_check_date)}</time>
                              </span>
                            ) : (
                              'nie geprüft'
                            ),
                          )}
                        />
                      ))}
                    </ul>
                  )}
                  {open.length > SHOWN_ROWS && (
                    <Button
                      variant="text"
                      size="sm"
                      icon={allOpen ? 'expand-less' : 'expand-more'}
                      onClick={() => setAllOpen(!allOpen)}
                    >
                      {allOpen ? 'Weniger' : `Alle ${open.length}`}
                    </Button>
                  )}
                </section>
              )}

              {shown.repairs && <ReportRepairs repairs={repairs} rows={allRows} />}

              {shown.checks && (
                <section className="gear-section" aria-labelledby="report-checks-title">
                  <h2 id="report-checks-title" className="gear-section-title">
                    Einzelne Prüfungen
                    <span className="gear-section-count">{checks.length}</span>
                  </h2>
                  {checks.length === 0 && <p className="report-done">Keine Prüfungen im Zeitraum.</p>}
                  <ul className="gear-lines" aria-label="Prüfungen, neueste zuerst">
                    {shownChecks.map((check) => {
                      const passed = check.check_result === 'Passed'
                      return (
                        <GearLine
                          key={check.material_id}
                          href={link(path(`/material/${check.material_id}`))}
                          mark={
                            <Icon
                              name={check.repair ? 'build' : passed ? 'check-circle' : 'cancel'}
                              size={20}
                              filled
                              className={`gear-mark gear-ink-${passed ? 'success' : 'error'}`}
                            />
                          }
                          title={
                            check.alt_name || (
                              <span className={check.tag_id ? 'gear-mono' : undefined}>{check.tag_id || 'Ohne Tag'}</span>
                            )
                          }
                          sub={joinParts(
                            <StateWord key="r" tone={passed ? 'success' : 'error'}>
                              {check.repair ? REPAIR_LABEL : (checkResultLabel[check.check_result] ?? check.check_result)}
                            </StateWord>,
                            <time key="t" dateTime={check.check_date}>
                              {formatDateTime(check.check_date)}
                            </time>,
                            check.material_type,
                            check.alt_name && check.tag_id ? (
                              <span key="tag" className="gear-mono">
                                {check.tag_id}
                              </span>
                            ) : null,
                          )}
                          note={[check.repair && check.parts?.length ? `Getauscht: ${check.parts.join(', ')}` : '', check.note]
                            .filter(Boolean)
                            .join('\n')}
                        />
                      )
                    })}
                  </ul>
                  {checks.length > SHOWN_ROWS && (
                    <Button
                      variant="text"
                      size="sm"
                      icon={allChecks ? 'expand-less' : 'expand-more'}
                      onClick={() => setAllChecks(!allChecks)}
                    >
                      {allChecks ? 'Weniger' : `Alle ${checks.length}`}
                    </Button>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      )}

      <SignOffList version={signOffs} />
    </>
  )
}
