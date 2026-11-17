import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { ApiError, exportPdf, getStatistics } from '../../api'
import { checkResultLabel, formatDate, today } from '../../format'
import { useDebounced } from '../../hooks'
import type { Statistics } from '../../types'
import {
  Button,
  Card,
  Chip,
  EmptyState,
  Icon,
  Notice,
  PageHeader,
  Skeleton,
  StatCard,
  TextField,
  useSnackbar,
} from '../../ui'
import { LoadFailed } from './bits'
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

type PresetKey = 'year' | 'last-year' | 'twelve-months'

function presetRange(key: PresetKey): Range {
  const now = new Date()
  const year = now.getFullYear()
  switch (key) {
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

const presets: { key: PresetKey; label: string }[] = [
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
  const [range, setRange] = useState<Range>(() => presetRange('year'))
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
          ? 'In diesem Zeitraum gibt es keine Prüfungen, der Bericht wäre leer.'
          : 'Der PDF-Bericht konnte nicht erstellt werden.',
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
      <PageHeader title="Auswertung" subtitle="Prüfungen in einem Zeitraum und der PDF-Prüfbericht." />

      <Card title="Zeitraum">
        <div className="report-range">
          <div className="gear-chips" role="group" aria-label="Schnellauswahl">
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
          <div className="report-dates">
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
            <Notice variant="warning">Das Startdatum liegt nach dem Enddatum.</Notice>
          )}
        </div>
      </Card>

      {failed && (
        <LoadFailed onRetry={() => setAttempt((a) => a + 1)}>
          Die Auswertung konnte nicht geladen werden.
        </LoadFailed>
      )}

      {!failed && data === null && valid && (
        <div className="report-stats" aria-busy="true">
          <Skeleton shape="rect" height={104} />
          <Skeleton shape="rect" height={104} />
          <Skeleton shape="rect" height={104} />
        </div>
      )}

      {data && !failed && (
        <div className={loading ? 'stack gear-rows is-stale' : 'stack'} aria-busy={loading || undefined}>
          {data.summary.length === 0 ? (
            <EmptyState icon="calendar-month" title="Keine Prüfungen">
              <p>Zwischen {rangeLabel} wurde nichts geprüft. Wähle einen anderen Zeitraum.</p>
            </EmptyState>
          ) : (
            <>
              <div className="report-stats">
                <StatCard label="Teile geprüft" icon="fact-check" value={totals.all} tone="primary" />
                <StatCard label="Bestanden" icon="check-circle" value={totals.passed} tone="success" />
                <StatCard
                  label="Ausgesondert"
                  icon="cancel"
                  value={totals.discarded}
                  tone={totals.discarded > 0 ? 'error' : 'neutral'}
                />
              </div>

              <Card title="Nach Materialtyp" subtitle="Pro Teil zählt die letzte Prüfung im Zeitraum.">
                <div className="report-table-wrap">
                  <table className="report-table">
                    <caption className="visually-hidden">Geprüfte Teile nach Materialtyp, {rangeLabel}</caption>
                    <thead>
                      <tr>
                        <th scope="col">Materialtyp</th>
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
              </Card>

              <Card title="Einzelne Prüfungen" subtitle={`${checks.length} im Zeitraum, neueste zuerst`}>
                <ul className="gear-rows report-checks">
                  {shownChecks.map((check, index) => {
                    const passed = check.check_result === 'Passed'
                    return (
                      <li key={`${check.tag_id}-${check.check_date}-${index}`} className="gear-row">
                        <span className="gear-row-link">
                          <span
                            className={`gear-tile ${passed ? 'gear-tone-success' : 'gear-tile-overdue gear-tone-error'}`}
                            aria-hidden="true"
                          >
                            <Icon name={passed ? 'check' : 'close'} size={22} />
                          </span>
                          <span className="gear-row-text">
                            <span className={`gear-row-title${check.tag_id ? ' gear-mono' : ''}`}>
                              {check.tag_id || 'Ohne Tag'}
                            </span>
                            <span className="gear-row-meta">{check.material_type}</span>
                            <span className="gear-row-check">{formatDate(check.check_date)}</span>
                          </span>
                          <span className="gear-row-side">
                            <span className={`gear-pill ${passed ? 'gear-tone-success' : 'gear-tone-error'}`}>
                              {checkResultLabel[check.check_result] ?? check.check_result}
                            </span>
                          </span>
                        </span>
                      </li>
                    )
                  })}
                </ul>
                {checks.length > SHOWN_CHECKS && (
                  <div>
                    <Button
                      variant="text"
                      icon={allChecks ? 'expand-less' : 'expand-more'}
                      onClick={() => setAllChecks(!allChecks)}
                    >
                      {allChecks ? 'Weniger anzeigen' : `Alle ${checks.length} anzeigen`}
                    </Button>
                  </div>
                )}
              </Card>
            </>
          )}
        </div>
      )}

      <Card title="PDF-Prüfbericht" subtitle={`Alle Prüfungen von ${rangeLabel} zum Ausdrucken oder Ablegen.`}>
        <form className="stack" onSubmit={pdf}>
          <TextField label="Titel des Berichts" value={title} onChange={setTitle} maxLength={80} />
          {pdfError && <Notice variant="error">{pdfError}</Notice>}
          <div className="actions">
            <Button
              type="submit"
              icon="download"
              busy={pdfBusy}
              disabled={!range.start || !range.end || range.start > range.end}
            >
              PDF herunterladen
            </Button>
          </div>
        </form>
      </Card>
    </>
  )
}
