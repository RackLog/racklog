import { useState, type FormEvent } from 'react'
import { importCsv } from '../api'
import { useMaterialTypes } from '../hooks'
import { link } from '../route'
import type { ImportResult } from '../types'
import { Button, Card, Notice, SelectField } from '../ui'

/**
 * Imports gear from a CSV file. Give it the organization as `key` so it resets
 * when the organization changes.
 */
export function Import() {
  const types = useMaterialTypes()
  const [typeId, setTypeId] = useState<number | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!file || typeId === null) return

    setBusy(true)
    setError(null)
    setResult(null)
    try {
      setResult(await importCsv({ file, materialTypeId: typeId }))
    } catch {
      setError(
        'Die Datei konnte nicht importiert werden. Hat sie die Spalten „uuid“ und „date“ und Semikolons als Trennzeichen?',
      )
    } finally {
      setBusy(false)
    }
  }

  const failures = result?.errors ?? []

  return (
    <>
      <Card title="Material aus CSV importieren">
        <p className="muted">
          Die Datei braucht eine Kopfzeile und Semikolons als Trennzeichen. Pflicht sind die Spalten{' '}
          <code>uuid</code> (Tag-ID) und <code>date</code> (letzte Prüfung als TT.MM.JJJJ), optional
          ist <code>alt_name</code> (Bezeichnung). Jedes Teil wird mit einer bestandenen Prüfung an
          diesem Datum angelegt.
        </p>
        <pre className="example">
          {'uuid;alt_name;date\n04A1B2C3D4E5F6;HMS 1;17.03.2025\n04A1B2C3D4E5F7;HMS 2;17.03.2025'}
        </pre>

        {types?.length === 0 ? (
          <Notice>
            Lege zuerst einen <a href={link('/typen')}>Materialtyp</a> an. Alle Teile einer Datei
            bekommen denselben Typ.
          </Notice>
        ) : (
          <form className="stack" onSubmit={submit}>
            <SelectField
              label="Materialtyp für alle Teile der Datei"
              placeholder="Bitte wählen"
              options={(types ?? []).map((t) => ({ value: t.id, label: t.name }))}
              value={typeId}
              onChange={setTypeId}
              required
            />
            <div className="field">
              <label htmlFor="import-file">CSV-Datei</label>
              <input
                id="import-file"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                required
              />
            </div>
            {error && <Notice variant="error">{error}</Notice>}
            <div className="actions">
              <Button type="submit" busy={busy}>
                Importieren
              </Button>
            </div>
          </form>
        )}
      </Card>

      {result && (
        <Card title="Ergebnis">
          <Notice variant={result.failure_count === 0 ? 'success' : 'info'}>
            {result.success_count} importiert, {result.failure_count} übersprungen.
          </Notice>
          {failures.length > 0 && (
            <ul className="plain-list">
              {failures.map((message, index) => (
                <li key={index}>{message}</li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  )
}
