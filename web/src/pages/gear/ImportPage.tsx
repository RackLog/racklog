import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { importCsvAt } from '../../api'
import { signal } from '../../feedback'
import { today } from '../../format'
import { useCollections, useMaterialTypes } from '../../hooks'
import { link } from '../../route'
import { useSession } from '../../session'
import type { ImportResult } from '../../types'
import {
  Button,
  EmptyState,
  Icon,
  Notice,
  PageHeader,
  SelectField,
  TextField,
  useSnackbar,
} from '../../ui'
import { invalidateGearList } from './listStore'
import { isScannableExport } from './scannable'
import { ChosenFile, ScannableImport } from './ScannableImport'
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
function readPreview(text: string): Preview {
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

/** The day of the import as RFC 3339: now for today, else the start of that day here. */
const createdAtOf = (day: string): string =>
  day === today() ? new Date().toISOString() : new Date(`${day}T00:00:00`).toISOString()

/**
 * Imports gear from a CSV file, which is chosen first. A Scannable export is
 * recognized and handed to ScannableImport, which needs nothing else. An own
 * list (semicolon-separated, "tag_id" and "date") then asks for the type, the
 * day of recording and the collection: every row becomes a piece of gear with
 * a passed inspection at the date from the file; rows with a known tag ID are
 * skipped.
 */
export function Import() {
  const { path, can } = useSession()
  const snackbar = useSnackbar()
  const types = useMaterialTypes()
  const [typeId, setTypeId] = useState<number | null>(null)
  const collections = useCollections()
  // 0 is no collection.
  const [collectionId, setCollectionId] = useState(0)
  const [recorded, setRecorded] = useState(today())
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [scannable, setScannable] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const resultRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [result])

  async function choose(next: File | null) {
    setFile(next)
    setPreview(null)
    setScannable(false)
    setResult(null)
    setError(null)
    if (!next) return
    try {
      const text = (await next.text()).replace(/^\uFEFF/, '')
      if (isScannableExport(text.split(/\r?\n/, 1)[0])) setScannable(true)
      else setPreview(readPreview(text))
    } catch {
      setError('Datei nicht lesbar.')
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
      const imported = await importCsvAt({
        file,
        materialTypeId: typeId,
        collectionId: collectionId || undefined,
        createdAt: createdAtOf(recorded),
      })
      setResult(imported)
      invalidateGearList()
      signal(imported.failure_count === 0 ? 'success' : imported.success_count > 0 ? 'warning' : 'error')
      if (imported.success_count > 0) {
        snackbar.show(`${imported.success_count} ${imported.success_count === 1 ? 'Teil' : 'Teile'} importiert.`)
      }
      setFile(null)
      setPreview(null)
    } catch {
      signal('error')
      setError('Import fehlgeschlagen. Spalten „tag_id“ und „date“, Semikolon als Trenner?')
    } finally {
      setBusy(false)
    }
  }

  const failures = result?.errors ?? []
  const type = types?.find((t) => t.id === typeId)
  const header = <PageHeader title="Importieren" back={{ href: link(path('/material')), label: 'Material' }} />
  const clear = () => void choose(null)

  if (file && scannable) {
    return (
      <>
        {header}
        <ScannableImport
          file={file}
          fileRow={<ChosenFile file={file} meta={`Scannable-Export · ${size(file.size)}`} onClear={clear} />}
        />
      </>
    )
  }

  // An own list with the columns it needs; only then do type and date matter.
  const ownList = preview !== null && preview.missing.length === 0

  return (
    <>
      {header}

      <form className="gear-panel stack gear-tight" onSubmit={submit}>
        {file ? (
          <ChosenFile
            file={file}
            meta={[
              ownList && 'Eigene Liste',
              preview && `${preview.count} ${preview.count === 1 ? 'Zeile' : 'Zeilen'}`,
              size(file.size),
            ]
              .filter(Boolean)
              .join(' · ')}
            onClear={clear}
          />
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
            <Icon name="upload-file" size={32} className="import-drop-icon" />
            <span className="import-drop-title">CSV-Datei wählen</span>
            <span className="import-drop-text">Inventar-Export aus Scannable oder eigene Liste</span>
            <input
              type="file"
              accept=".csv,text/csv"
              aria-label="CSV-Datei"
              onChange={(e) => void choose(e.target.files?.[0] ?? null)}
            />
          </label>
        )}

        {!file && (
          <ul className="import-kinds" aria-label="Was erkannt wird">
            <li className="import-kind">
              <Icon name="inventory" size={20} className="import-kind-icon" />
              <span>
                <strong>Scannable:</strong> Typen, Sammlungen, Seriennummern und letzte Prüfung kommen mit. Kein Typ
                und kein Datum nötig.
              </span>
            </li>
            <li className="import-kind">
              <Icon name="description" size={20} className="import-kind-icon" />
              <span>
                <strong>Eigene Liste:</strong> Tag-IDs mit Datum, alle vom selben Typ. Den Typ wählst du nach der
                Datei.
              </span>
            </li>
          </ul>
        )}

        {preview && preview.missing.length > 0 && (
          <Notice variant="warning">
            Kein Scannable-Export und keine eigene Liste: Es fehlt {preview.missing.map((m) => `„${m}“`).join(' und ')}.
            Gefunden: {preview.columns.join(', ') || 'nichts'}.
          </Notice>
        )}

        {ownList &&
          (types?.length === 0 ? (
            <EmptyState
              icon="category"
              title="Für eine eigene Liste erst einen Materialtyp anlegen"
              action={
                can('admin') && (
                  <Button icon="library-add" href={link(path('/typen'))}>
                    Zu den Materialtypen
                  </Button>
                )
              }
            />
          ) : (
            <>
              <div className="gear-pair">
                <SelectField
                  label="Materialtyp"
                  placeholder={types ? 'Bitte wählen' : 'Lädt …'}
                  options={(types ?? []).map((t) => ({ value: t.id, label: t.name }))}
                  value={typeId}
                  onChange={setTypeId}
                  required
                />
                <TextField
                  label="Erfassungsdatum"
                  type="date"
                  max={today()}
                  value={recorded}
                  onChange={setRecorded}
                  required
                />
              </div>
              {type && <p className="field-note">{intervalLabel(type.check_interval_days)}</p>}
              {(collections?.length ?? 0) > 0 && (
                <SelectField
                  label="Sammlung"
                  options={[
                    { value: 0, label: 'Keine Sammlung' },
                    ...(collections ?? []).map((c) => ({ value: c.id, label: c.name })),
                  ]}
                  value={collectionId}
                  onChange={setCollectionId}
                />
              )}
            </>
          ))}

        {(!file || (preview && preview.missing.length > 0)) && (
          <details className="disclosure import-format">
            <summary>
              <span>Format der eigenen Liste</span>
              <Icon name="expand-more" className="disclosure-chevron" />
            </summary>
            <p className="field-note">
              Semikolon als Trenner, Spalten „tag_id“ und „date“, „alt_name“ für die Bezeichnung. Jede Zeile wird ein
              Teil mit einer bestandenen Prüfung an ihrem Datum.
            </p>
            <pre className="example">
              {'tag_id;alt_name;date\n04A1B2C3D4E5F6;HMS 1;17.03.2025\n04A1B2C3D4E5F7;HMS 2;17.03.2025'}
            </pre>
          </details>
        )}

        {ownList && preview.rows.length > 0 && (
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
        {error && <Notice variant="error">{error}</Notice>}
        {ownList && types?.length !== 0 && (
          <Button type="submit" size="lg" busy={busy} icon="upload" disabled={typeId === null || !recorded || preview.count === 0}>
            {`${preview.count} ${preview.count === 1 ? 'Zeile' : 'Zeilen'} importieren`}
          </Button>
        )}
      </form>

      {result && (
        <section ref={resultRef} className="gear-section gear-scroll-target" aria-labelledby="import-result-title">
          <h2 id="import-result-title" className="gear-section-title">
            Ergebnis
            {result.success_count > 0 && (
              <Button variant="text" size="sm" icon="inventory" href={link(path('/material'))} className="gear-section-action">
                Zum Material
              </Button>
            )}
          </h2>
          <p className="gear-numbers">
            <span className="gear-number">
              <Icon name="check-circle" size={18} filled className="gear-ink-success" />
              <strong>{result.success_count}</strong> importiert
            </span>
            <span className="gear-number">
              <Icon name="block" size={18} className={result.failure_count > 0 ? 'gear-ink-warning' : 'gear-ink-neutral'} />
              <strong>{result.failure_count}</strong> übersprungen
            </span>
          </p>
          {failures.length > 0 && (
            <ul className="import-errors" aria-label="Nicht übernommene Zeilen">
              {failures.map((message, index) => (
                <li key={index}>{message}</li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  )
}
