import { useEffect, useState, type ReactNode } from 'react'
import { ApiError, importScannable } from '../../api'
import { signal } from '../../feedback'
import { link } from '../../route'
import { useSession } from '../../session'
import type { ScannableResult } from '../../types'
import { Button, Icon, IconButton, LoadingIndicator, Notice, SelectField, useSnackbar } from '../../ui'
import { Fact } from './DetailParts'
import { invalidateGearList } from './listStore'
import './gear.css'

const INTERVALS = [
  { value: 365, label: 'Jährlich' },
  { value: 182, label: 'Halbjährlich' },
  { value: 730, label: 'Alle 2 Jahre' },
  { value: 0, label: 'Kein Intervall' },
]

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

const failure = (err: unknown): string =>
  err instanceof ApiError && err.status === 400 && err.message
    ? `Nicht lesbar: ${err.message}`
    : 'Der Server hat die Datei nicht angenommen.'

/** The dry run for one interval. */
interface Plan {
  days: number
  result?: ScannableResult
  error?: string
}

/**
 * Imports a Scannable inventory export: first a dry run that shows what will
 * happen, then the import. Material types and collections are created on
 * the way, so it is for admins. A new file mounts it anew.
 */
export function ScannableImport({ file, fileRow }: { file: File; fileRow: ReactNode }) {
  const { path, can } = useSession()
  const snackbar = useSnackbar()
  const admin = can('admin')
  const [days, setDays] = useState(365)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [done, setDone] = useState<ScannableResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)

  useEffect(() => {
    if (!admin) return
    let cancelled = false
    importScannable({ file, checkIntervalDays: days, dryRun: true }).then(
      (result) => !cancelled && setPlan({ days, result }),
      (err) => !cancelled && setPlan({ days, error: failure(err) }),
    )
    return () => {
      cancelled = true
    }
  }, [file, days, admin])

  async function run() {
    setBusy(true)
    setRunError(null)
    try {
      const result = await importScannable({ file, checkIntervalDays: days, dryRun: false })
      setDone(result)
      invalidateGearList()
      signal('success')
      snackbar.show(`${count(result.materials, 'Teil', 'Teile')} importiert.`)
    } catch (err) {
      signal('error')
      setRunError(failure(err))
    } finally {
      setBusy(false)
    }
  }

  // A plan for another interval is out of date while the new one loads.
  const current = plan?.days === days ? plan : null
  const preview = current?.result ?? null
  const error = runError ?? current?.error ?? null
  const shown = done ?? preview

  return (
    <>
      <div className="gear-panel stack gear-tight">
        {fileRow}
        <Notice variant="info">
          Scannable-Export erkannt. Produkte werden zu Materialtypen, Labels zu Sammlungen, die letzte Prüfung kommt mit.
        </Notice>
        {!admin && (
          <Notice variant="warning">
            Einen Scannable-Export importieren nur Admins, weil dabei Materialtypen und Sammlungen angelegt werden.
          </Notice>
        )}
        {admin && !done && (
          <>
            <SelectField
              label="Prüfintervall neuer Typen"
              options={INTERVALS}
              value={days}
              onChange={setDays}
              disabled={busy}
            />
            <p className="field-note">
              Typen aus dem Katalog bringen ihr eigenes Intervall mit. Vorhandene Typen bleiben, wie sie sind.
            </p>
          </>
        )}
        {error && <Notice variant="error">{error}</Notice>}
        {admin && !shown && !error && <LoadingIndicator label="Datei wird geprüft" size={32} />}
        {preview && !done && (
          <Button size="lg" icon="upload" busy={busy} disabled={preview.materials === 0} onClick={() => void run()}>
            {preview.materials === 0
              ? 'Nichts Neues zu importieren'
              : `${count(preview.materials, 'Teil', 'Teile')} importieren`}
          </Button>
        )}
      </div>

      {shown && (
        <section className="gear-section" aria-labelledby="scannable-result-title">
          <h2 id="scannable-result-title" className="gear-section-title">
            {done ? 'Ergebnis' : 'Vorschau'}
            {done && done.materials > 0 && (
              <Button
                variant="text"
                size="sm"
                icon="inventory"
                href={link(path('/material'))}
                className="gear-section-action"
              >
                Zum Material
              </Button>
            )}
          </h2>
          <ScannableSummary result={shown} />
        </section>
      )}
    </>
  )
}

function ScannableSummary({ result }: { result: ScannableResult }) {
  const will = result.dry_run
  const join = (parts: (string | false)[]) => parts.filter(Boolean).join(' · ')
  const gear = join([
    count(result.materials, 'Teil', 'Teile') +
      (!will ? ' importiert' : result.materials === 1 ? ' wird importiert' : ' werden importiert'),
    result.with_tag > 0 && `${result.with_tag} mit Tag`,
    result.with_serial > 0 && `${result.with_serial} mit Seriennummer`,
  ])
  const checks = join([
    `${result.checks} übernommen`,
    result.discarded > 0 && `davon ${result.discarded} ausgesondert`,
    result.without_check > 0 && `${result.without_check} ohne Prüfung`,
  ])
  const types = join([
    `${result.types_created} neu`,
    result.types_from_catalog > 0 && `davon ${result.types_from_catalog} aus dem Katalog`,
    result.types_reused > 0 && `${result.types_reused} vorhanden`,
  ])
  const collections = join([
    result.collections_created.length > 0 && `neu: ${result.collections_created.join(', ')}`,
    result.collections_reused.length > 0 && `vorhanden: ${result.collections_reused.join(', ')}`,
  ])
  const skipped = result.notes.filter((n) => n.skipped).length
  const hints = result.notes.filter((n) => !n.skipped)

  return (
    <div className="stack gear-tight">
      <dl className="gear-facts">
        <Fact label="Material" wide>
          {gear}
        </Fact>
        <Fact label="Prüfungen" wide>
          {checks}
        </Fact>
        <Fact label="Materialtypen" wide>
          {types}
        </Fact>
        <Fact label="Sammlungen" wide>
          {collections || 'keine'}
        </Fact>
      </dl>
      {skipped > 0 && (
        <p className="gear-numbers">
          <span className="gear-number">
            <Icon name="block" size={18} className="gear-ink-neutral" />
            <strong>{skipped}</strong> schon importiert, {will ? 'werden übersprungen' : 'übersprungen'}
          </span>
        </p>
      )}
      {hints.length > 0 && (
        <>
          <h3 className="gear-section-title">{count(hints.length, 'Hinweis', 'Hinweise')}</h3>
          <ul className="import-errors" aria-label="Hinweise zum Import">
            {hints.map((note, index) => (
              <li key={index}>
                Zeile {note.line} · {note.item}: {note.text}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

/** The chosen file, with a button to choose another. */
export function ChosenFile({ file, meta, onClear }: { file: File; meta: string; onClear: () => void }) {
  return (
    <div className="import-file">
      <Icon name="description" />
      <span className="import-file-text">
        <span className="import-file-name">{file.name}</span>
        <span className="import-file-meta">{meta}</span>
      </span>
      <IconButton icon="close" label="Andere Datei wählen" onClick={onClear} />
    </div>
  )
}
