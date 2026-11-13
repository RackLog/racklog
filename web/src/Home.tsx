import { useEffect, useState, type FormEvent } from 'react'
import {
  createMandate,
  listMandates,
  listMaterialTypes,
  setMandate,
  type Mandate,
  type MaterialType,
} from './api'

const MANDATE_KEY = 'racklog.mandate'

// Remembers the last mandate on this device. Purely a convenience: the app
// works without it, e.g. in a private window.
function rememberedMandate(): number | null {
  try {
    const value = Number(localStorage.getItem(MANDATE_KEY))
    return Number.isInteger(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

function rememberMandate(id: number): void {
  try {
    localStorage.setItem(MANDATE_KEY, String(id))
  } catch {
    // Storage is unavailable, nothing to do.
  }
}

function pickMandate(mandates: Mandate[]): number | null {
  const remembered = rememberedMandate()
  if (mandates.some((m) => m.id === remembered)) return remembered
  return (mandates.find((m) => m.is_default) ?? mandates[0])?.id ?? null
}

export function Home({ onLogout }: { onLogout: () => void }) {
  const [mandates, setMandates] = useState<Mandate[] | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [loaded, setLoaded] = useState<{ mandate: number; types: MaterialType[] } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    listMandates()
      .then((list) => {
        if (cancelled) return
        setMandates(list)
        setSelected(pickMandate(list))
      })
      .catch(() => !cancelled && setError('Die Bestände konnten nicht geladen werden.'))
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    setMandate(selected)
    if (selected === null) return

    rememberMandate(selected)
    let cancelled = false
    listMaterialTypes()
      .then((types) => !cancelled && setLoaded({ mandate: selected, types }))
      .catch(() => !cancelled && setError('Die Materialtypen konnten nicht geladen werden.'))
    return () => {
      cancelled = true
    }
  }, [selected])

  // Types loaded for another mandate count as "still loading".
  const types = loaded?.mandate === selected ? loaded.types : null

  function mandateCreated(mandate: Mandate) {
    setMandates((list) => [...(list ?? []), mandate])
    setSelected(mandate.id)
  }

  return (
    <>
      <header className="topbar">
        <strong>RackLog</strong>
        {mandates && mandates.length > 0 && (
          <select
            aria-label="Bestand"
            value={selected ?? ''}
            onChange={(e) => setSelected(Number(e.target.value))}
          >
            {mandates.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="quiet" onClick={onLogout}>
          Abmelden
        </button>
      </header>

      <main className="page">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        {mandates === null && !error && <p className="muted">Lädt …</p>}

        {mandates?.length === 0 && <FirstMandate onCreated={mandateCreated} />}

        {selected !== null && (
          <section className="card">
            <h2>Materialtypen</h2>
            {types === null && !error && <p className="muted">Lädt …</p>}
            {types?.length === 0 && (
              <p className="muted">In diesem Bestand gibt es noch keine Materialtypen.</p>
            )}
            {types && types.length > 0 && (
              <ul className="list">
                {types.map((t) => (
                  <li key={t.id}>
                    <span>{t.name}</span>
                    <span className="muted">
                      {t.check_interval_days
                        ? `Prüfung alle ${t.check_interval_days} Tage`
                        : 'kein Prüfintervall'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </main>
    </>
  )
}

function FirstMandate({ onCreated }: { onCreated: (mandate: Mandate) => void }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      onCreated(await createMandate(name.trim()))
    } catch {
      setError('Der Bestand konnte nicht angelegt werden.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>Ersten Bestand anlegen</h2>
      <p className="muted">
        Ein Bestand ist ein getrenntes Inventar, zum Beispiel pro Verein oder Standort.
      </p>
      <label>
        Name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          minLength={2}
          maxLength={100}
          required
        />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy}>
        Anlegen
      </button>
    </form>
  )
}
