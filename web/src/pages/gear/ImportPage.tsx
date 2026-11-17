import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { importCsv } from '../../api'
import { useMaterialTypes } from '../../hooks'
import { link } from '../../route'
import { useSession } from '../../session'
import type { ImportResult } from '../../types'
import {
  Button,
  Card,
  EmptyState,
  Icon,
  IconButton,
  Notice,
  PageHeader,
  SelectField,
  StatCard,
  useSnackbar,
} from '../../ui'
import { invalidateGearList } from './listStore'
import { intervalLabel } from './status'
import './gear.css'

interface Preview {
  columns: string[]
  rows: string[][]
  /** Data rows without the header. */
  count: number
  missing: string[]
}

const REQUIRED = ['tag_id', 'date']

/** A first look at the file, so a wrong separator shows up before the upload. */
async function readPreview(file: File): Promise<Preview> {
  const text = (await file.text()).replace(/^\uFEFF/, '')
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '')
  const columns = (lines[0] ?? '').split(';').map((c) => c.trim())
  const lower = columns.map((c) => c.toLowerCase())
  return {
    columns,
    rows: lines.slice(1, 4).map((line) => line.split(';').map((c) => c.trim())),
    count: Math.max(0, lines.length - 1),
    // Files written for earlier versions call the tag column "uuid".
    missing: REQUIRED.filter(
      (name) => !lower.includes(name) && !(name === 'tag_id' && lower.includes('uuid')),
    ),
  }
}

const size = (bytes: number): string =>
  bytes < 1024 ? `${bytes} Byte` : `${(bytes / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} KB`

/**
 * Imports gear from a semicolon-separated CSV file, in three steps: type,
 * file, import. Every row becomes a piece of gear with a passed inspection.
 */
export function Import() {
  const { path, can } = useSession()
  const snackbar = useSnackbar()
  const types = useMaterialTypes()
  const [typeId, setTypeId] = useState<number | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const resultRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [result])

  async function choose(next: File | null) {
    setFile(next)
    setPreview(null)
    setResult(null)
    setError(null)
    if (!next) return
    try {
      setPreview(await readPreview(next))
    } catch {
      setError('Die Datei konnte nicht gelesen werden.')
    }
  }

  function drop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault()
    setDragging(false)
    const dropped = event.dataTransfer.files[0]
    if (dropped) void choose(dropped)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!file || typeId === null) return

    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const imported = await importCsv({ file, materialTypeId: typeId })
      setResult(imported)
      invalidateGearList()
      if (imported.success_count > 0) {
        snackbar.show(`${imported.success_count} ${imported.success_count === 1 ? 'Teil' : 'Teile'} importiert.`)
      }
      setFile(null)
      setPreview(null)
    } catch {
      setError(
        'Die Datei konnte nicht importiert werden. Hat sie die Spalten „tag_id“ und „date“ und Semikolons als Trennzeichen?',
      )
    } finally {
      setBusy(false)
    }
  }

  const failures = result?.errors ?? []
  const type = types?.find((t) => t.id === typeId)
  const header = (
    <PageHeader
      title="Import"
      back={{ href: link(path('/material')), label: 'Material' }}
      subtitle="Material aus einer CSV-Datei übernehmen, zum Beispiel aus einer alten Liste."
    />
  )

  if (types?.length === 0) {
    return (
      <>
        {header}
        <EmptyState
          icon="category"
          title="Erst einen Materialtyp anlegen"
          action={
            can('admin') && (
              <Button icon="library-add" href={link(path('/typen'))}>
                Zu den Materialtypen
              </Button>
            )
          }
        >
          <p>Alle Teile einer Datei bekommen denselben Materialtyp. Lege zuerst einen an.</p>
        </EmptyState>
      </>
    )
  }

  return (
    <>
      {header}

      <form onSubmit={submit}>
        <ol className="import-steps">
          <li className={typeId !== null ? 'import-step is-done' : 'import-step'}>
            <div className="import-step-body">
              <h2 className="import-step-title">Materialtyp wählen</h2>
              <SelectField
                label="Materialtyp für alle Teile der Datei"
                placeholder={types ? 'Bitte wählen' : 'Lädt …'}
                options={(types ?? []).map((t) => ({ value: t.id, label: t.name }))}
                value={typeId}
                onChange={setTypeId}
                required
              />
              {type && <p className="field-note">{intervalLabel(type.check_interval_days)}</p>}
            </div>
          </li>

          <li className={preview && preview.missing.length === 0 ? 'import-step is-done' : 'import-step'}>
            <div className="import-step-body">
              <h2 className="import-step-title">Datei auswählen</h2>
              <p className="muted">
                Kopfzeile und Semikolons als Trennzeichen. Pflicht sind <code>tag_id</code> (Tag-ID) und{' '}
                <code>date</code> (letzte Prüfung als TT.MM.JJJJ), optional <code>alt_name</code>{' '}
                (Bezeichnung).
              </p>
              <pre className="example">
                {'tag_id;alt_name;date\n04A1B2C3D4E5F6;HMS 1;17.03.2025\n04A1B2C3D4E5F7;HMS 2;17.03.2025'}
              </pre>
              {file ? (
                <div className="import-file">
                  <Icon name="description" />
                  <span className="import-file-text">
                    <span className="import-file-name">{file.name}</span>
                    <span className="import-file-meta">
                      {size(file.size)}
                      {preview && ` · ${preview.count} ${preview.count === 1 ? 'Zeile' : 'Zeilen'}`}
                    </span>
                  </span>
                  <IconButton icon="close" label="Andere Datei wählen" onClick={() => void choose(null)} />
                </div>
              ) : (
                <label
                  className={dragging ? 'import-drop is-over' : 'import-drop'}
                  onDragOver={(event) => {
                    event.preventDefault()
                    setDragging(true)
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={drop}
                >
                  <Icon name="upload-file" size={36} />
                  <span className="import-drop-title">CSV-Datei auswählen</span>
                  <span>oder hierher ziehen</span>
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    aria-label="CSV-Datei"
                    onChange={(e) => void choose(e.target.files?.[0] ?? null)}
                  />
                </label>
              )}
              {preview && preview.missing.length > 0 && (
                <Notice variant="warning">
                  In der Kopfzeile fehlt {preview.missing.map((m) => `„${m}“`).join(' und ')}. Gefunden:{' '}
                  {preview.columns.join(', ') || 'nichts'}. Sind Semikolons die Trennzeichen?
                </Notice>
              )}
              {preview && preview.missing.length === 0 && preview.rows.length > 0 && (
                <div className="report-table-wrap import-preview">
                  <table className="report-table">
                    <caption className="visually-hidden">Die ersten Zeilen der Datei</caption>
                    <thead>
                      <tr>
                        {preview.columns.map((c, i) => (
                          <th key={i}>{c}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((row, r) => (
                        <tr key={r}>
                          {preview.columns.map((_, c) => (
                            <td key={c} className="gear-mono">
                              {row[c] ?? ''}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </li>

          <li className="import-step">
            <div className="import-step-body">
              <h2 className="import-step-title">Importieren</h2>
              <p className="muted">
                Jedes Teil wird mit einer bestandenen Prüfung am Datum aus der Datei angelegt. Zeilen
                mit einer Tag-ID, die es schon gibt, werden übersprungen.
              </p>
              {error && <Notice variant="error">{error}</Notice>}
              <div className="actions">
                <Button
                  type="submit"
                  size="lg"
                  busy={busy}
                  icon="upload"
                  disabled={!file || typeId === null || (preview !== null && preview.missing.length > 0)}
                >
                  {preview ? `${preview.count} ${preview.count === 1 ? 'Zeile' : 'Zeilen'} importieren` : 'Importieren'}
                </Button>
              </div>
            </div>
          </li>
        </ol>
      </form>

      {result && (
        <div ref={resultRef} className="gear-scroll-target">
        <Card
          title="Ergebnis"
          actions={
            result.success_count > 0 && (
              <Button variant="tonal" icon="inventory" href={link(path('/material'))}>
                Zum Material
              </Button>
            )
          }
        >
          <div className="report-stats">
            <StatCard label="Importiert" icon="check-circle" value={result.success_count} tone="success" />
            <StatCard
              label="Übersprungen"
              icon="block"
              value={result.failure_count}
              tone={result.failure_count > 0 ? 'warning' : 'neutral'}
            />
          </div>
          {failures.length > 0 && (
            <>
              <p className="muted">Diese Zeilen wurden nicht übernommen:</p>
              <ul className="import-errors">
                {failures.map((message, index) => (
                  <li key={index}>{message}</li>
                ))}
              </ul>
            </>
          )}
        </Card>
        </div>
      )}
    </>
  )
}
