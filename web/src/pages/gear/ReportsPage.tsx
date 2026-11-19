import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { ApiError, exportPdf, getStatistics } from '../../api'
import { checkResultLabel, formatDate, today } from '../../format'
import { useDebounced } from '../../hooks'
import type { Statistics } from '../../types'
import {
  Button,
  Chip,
  EmptyState,
  Icon,
  Notice,
  PageHeader,
  Skeleton,
  TextField,
  useSnackbar,
} from '../../ui'
import { GearLine, LoadFailed, StateWord } from './bits'
import { joinParts } from './joinParts'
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

const SHOWN_CHECKS = 30

/**
 * Inspections in a date range: summary by type, the single inspections and
 * the PDF inspection report.
 */
export function Reports() {
  const snackbar = useSnackbar()
  const [range, setRange] = useState<Range>(() => presetRange('thirty-days'))
  const [title, setTitle] = useState('PSA-Prüfbericht')
  const [stats, setStats] = useState<{ key: string; data: Statistics } | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [pdfError, setPdfError] = useState<string | null>(null)
  const [allChecks, setAllChecks] = useState(false)

  // Typing a date fires a change per digit; wait until it settles.
  const settled = useDebounced(range, 400)
  const valid = Boolean(settled.start && settled.end && settled.start <= settled.end)
  const key = `${settled.start}|${settled.end}`
  const preset = presets.find((p) => {
    const r = presetRange(p.key)
    return r.start === range.start && r.end === range.end
  })?.key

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

  async function pdf(event: FormEvent) {
    event.preventDefault()
    setPdfBusy(true)
    setPdfError(null)
    try {
      const name = title.trim() || 'PSA-Prüfbericht'
      download(await exportPdf(range.start, range.end, name), `${name.replaceAll(/\s+/g, '-')}.pdf`)
      snackbar.show('PDF-Bericht heruntergeladen.')
    } catch (err) {
      setPdfError(
        err instanceof ApiError && err.status === 404
          ? 'Keine Prüfungen im Zeitraum.'
          : 'PDF nicht erstellt.',
      )
    } finally {
      setPdfBusy(false)
    }
  }

  const data = stats?.data ?? null
  const loading = valid && stats?.key !== key && !failed
  const totals = useMemo(() => {
    const passed = data?.summary.reduce((sum, row) => sum + row.passed_count, 0) ?? 0
    const discarded = data?.summary.reduce((sum, row) => sum + row.discarded_count, 0) ?? 0
    return { passed, discarded, all: passed + discarded }
  }, [data])
  const checks = useMemo(
    () => [...(data?.detailed ?? [])].sort((a, b) => b.check_date.localeCompare(a.check_date)),
    [data],
  )
  const shownChecks = allChecks ? checks : checks.slice(0, SHOWN_CHECKS)
  const rangeLabel = `${formatDate(range.start)} bis ${formatDate(range.end)}`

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
        <form className="gear-field-with-action" onSubmit={pdf}>
          <TextField label="Titel des PDF-Berichts" value={title} onChange={setTitle} maxLength={80} />
          <Button
            type="submit"
            icon="download"
            busy={pdfBusy}
            disabled={!range.start || !range.end || range.start > range.end}
          >
            PDF
          </Button>
        </form>
        {pdfError && <Notice variant="error">{pdfError}</Notice>}
      </div>

      {failed && <LoadFailed onRetry={() => setAttempt((a) => a + 1)} />}

      {!failed && data === null && valid && (
        <div className="stack gear-tight" aria-busy="true">
          <Skeleton width="60%" />
          <Skeleton shape="rect" height={160} />
        </div>
      )}

      {data && !failed && (
        <div className={loading ? 'stack is-stale' : 'stack'} aria-busy={loading || undefined}>
          {data.summary.length === 0 ? (
            <EmptyState icon="calendar-month" title="Keine Prüfungen im Zeitraum" />
          ) : (
            <>
              <p className="gear-numbers" aria-label={`Prüfungen ${rangeLabel}`}>
                <span className="gear-number">
                  <Icon name="fact-check" size={18} className="gear-ink-neutral" />
                  <strong>{totals.all}</strong> geprüft
                </span>
                <span className="gear-number">
                  <Icon name="check-circle" size={18} filled className="gear-ink-success" />
                  <strong>{totals.passed}</strong> bestanden
                </span>
                <span className="gear-number">
                  <Icon name="cancel" size={18} filled className={totals.discarded > 0 ? 'gear-ink-error' : 'gear-ink-neutral'} />
                  <strong>{totals.discarded}</strong> ausgesondert
                </span>
              </p>

              <section className="gear-section" aria-labelledby="report-types-title">
                <h2 id="report-types-title" className="gear-section-title">
                  Nach Materialtyp
                  <span className="gear-info" title="Pro Teil zählt die letzte Prüfung im Zeitraum.">
                    <Icon name="info" size={18} label="Pro Teil zählt die letzte Prüfung im Zeitraum." />
                  </span>
                </h2>
                <div className="report-table-wrap">
                  <table className="report-table">
                    <caption className="visually-hidden">Geprüfte Teile nach Materialtyp, {rangeLabel}</caption>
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
                        <th scope="col" className="num is-optional">
                          Gesamt
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.summary.map((row) => {
                        const all = row.passed_count + row.discarded_count
                        return (
                          <tr key={row.material_type}>
                            <th scope="row" className="report-type">
                              {row.material_type}
                              <span className="report-bar" aria-hidden="true">
                                <span
                                  className="report-bar-pass"
                                  style={{ width: `${(row.passed_count / Math.max(all, 1)) * 100}%` }}
                                />
                                <span
                                  className="report-bar-discard"
                                  style={{ width: `${(row.discarded_count / Math.max(all, 1)) * 100}%` }}
                                />
                              </span>
                            </th>
                            <td className="num">{row.passed_count}</td>
                            <td className="num">{row.discarded_count}</td>
                            <td className="num is-optional">{all}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                    <tfoot>
                      <tr>
                        <th scope="row">Summe</th>
                        <td className="num">{totals.passed}</td>
                        <td className="num">{totals.discarded}</td>
                        <td className="num is-optional">{totals.all}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>

              <section className="gear-section" aria-labelledby="report-checks-title">
                <h2 id="report-checks-title" className="gear-section-title">
                  Einzelne Prüfungen
                  <span className="gear-section-count">{checks.length}</span>
                </h2>
                <ul className="gear-lines" aria-label="Prüfungen, neueste zuerst">
                  {shownChecks.map((check, index) => {
                    const passed = check.check_result === 'Passed'
                    return (
                      <GearLine
                        key={`${check.tag_id}-${check.check_date}-${index}`}
                        mark={
                          <Icon
                            name={passed ? 'check-circle' : 'cancel'}
                            size={20}
                            filled
                            className={`gear-mark gear-ink-${passed ? 'success' : 'error'}`}
                          />
                        }
                        title={<span className={check.tag_id ? 'gear-mono' : undefined}>{check.tag_id || 'Ohne Tag'}</span>}
                        sub={joinParts(
                          <StateWord key="r" tone={passed ? 'success' : 'error'}>
                            {checkResultLabel[check.check_result] ?? check.check_result}
                          </StateWord>,
                          <time key="t" dateTime={check.check_date}>
                            {formatDateTime(check.check_date)}
                          </time>,
                          check.material_type,
                        )}
                      />
                    )
                  })}
                </ul>
                {checks.length > SHOWN_CHECKS && (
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
            </>
          )}
        </div>
      )}
    </>
  )
}
