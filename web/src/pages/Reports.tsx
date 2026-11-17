import { useState, type FormEvent } from 'react'
import { ApiError, exportPdf, getStatistics } from '../api'
import { checkResultLabel, formatDate, today } from '../format'
import type { Statistics } from '../types'
import { Badge, Button, Card, List, ListItem, Notice, TextField } from '../ui'

/** Offers a file to the browser as a download. */
function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

/**
 * Inspection statistics for a date range, with the PDF inspection report.
 * Give it the organization as `key` so it resets when the organization changes.
 */
export function Reports() {
  const [start, setStart] = useState(`${today().slice(0, 4)}-01-01`)
  const [end, setEnd] = useState(today())
  const [title, setTitle] = useState('PSA-Prüfbericht')

  const [stats, setStats] = useState<Statistics | null>(null)
  const [busy, setBusy] = useState<'stats' | 'pdf' | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function show(event: FormEvent) {
    event.preventDefault()
    setBusy('stats')
    setError(null)
    try {
      setStats(await getStatistics(start, end))
    } catch {
      setError('Die Auswertung konnte nicht geladen werden.')
    } finally {
      setBusy(null)
    }
  }

  async function pdf() {
    setBusy('pdf')
    setError(null)
    try {
      const name = title.trim() || 'PSA-Prüfbericht'
      download(await exportPdf(start, end, name), `${name.replaceAll(' ', '-')}.pdf`)
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 404
          ? 'In diesem Zeitraum gibt es keine Prüfungen.'
          : 'Der PDF-Bericht konnte nicht erstellt werden.',
      )
    } finally {
      setBusy(null)
    }
  }

  const total = stats?.summary.reduce((sum, row) => sum + row.passed_count + row.discarded_count, 0)

  return (
    <>
      <Card title="Auswertung">
        <form className="stack" onSubmit={show}>
          <div className="filters">
            <TextField
              label="Titel des Berichts"
              value={title}
              onChange={setTitle}
              maxLength={80}
            />
            <TextField
              label="Von"
              type="date"
              max={end}
              value={start}
              onChange={setStart}
              required
            />
            <TextField
              label="Bis"
              type="date"
              min={start}
              max={today()}
              value={end}
              onChange={setEnd}
              required
            />
          </div>
          {error && <Notice variant="error">{error}</Notice>}
          <div className="actions">
            <Button type="submit" busy={busy === 'stats'} disabled={busy !== null}>
              Anzeigen
            </Button>
            <Button
              variant="secondary"
              onClick={pdf}
              busy={busy === 'pdf'}
              disabled={busy !== null || !start || !end}
            >
              PDF-Bericht herunterladen
            </Button>
          </div>
        </form>
      </Card>

      {stats && (
        <Card title="Geprüftes Material nach Typ">
          {stats.summary.length === 0 ? (
            <p className="muted">In diesem Zeitraum gibt es keine Prüfungen.</p>
          ) : (
            <>
              <p className="muted">
                {total} Teile geprüft. Pro Teil zählt die jeweils letzte Prüfung im Zeitraum.
              </p>
              <table className="table">
                <thead>
                  <tr>
                    <th>Materialtyp</th>
                    <th className="num">Bestanden</th>
                    <th className="num">Ausgesondert</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.summary.map((row) => (
                    <tr key={row.material_type}>
                      <td>{row.material_type}</td>
                      <td className="num">{row.passed_count}</td>
                      <td className="num">{row.discarded_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </Card>
      )}

      {stats && stats.detailed.length > 0 && (
        <Card title="Einzelne Prüfungen">
          <List>
            {stats.detailed.map((check, index) => (
              <ListItem
                key={`${check.uuid}-${check.check_date}-${index}`}
                title={check.uuid}
                detail={`${check.material_type} · ${formatDate(check.check_date)}`}
                actions={
                  <Badge variant={check.check_result === 'Passed' ? 'success' : 'danger'}>
                    {checkResultLabel[check.check_result] ?? check.check_result}
                  </Badge>
                }
              />
            ))}
          </List>
        </Card>
      )}
    </>
  )
}
