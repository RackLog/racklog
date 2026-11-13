import { useEffect, useState, type FormEvent } from 'react'
import { createMandate, listMandates, setMandate } from './api'
import { MaterialTypes } from './pages/MaterialTypes'
import type { Mandate } from './types'
import { Button, Card, Notice, SelectField, TextField } from './ui'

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
  const [error, setError] = useState<string | null>(null)

  // The API client must know the mandate before any page loads its data,
  // so it is set here and not in an effect.
  function select(id: number | null) {
    setMandate(id)
    if (id !== null) rememberMandate(id)
    setSelected(id)
  }

  useEffect(() => {
    let cancelled = false
    listMandates()
      .then((list) => {
        if (cancelled) return
        setMandates(list)
        select(pickMandate(list))
      })
      .catch(() => !cancelled && setError('Die Bestände konnten nicht geladen werden.'))
    return () => {
      cancelled = true
    }
  }, [])

  function mandateCreated(mandate: Mandate) {
    setMandates((list) => [...(list ?? []), mandate])
    select(mandate.id)
  }

  return (
    <>
      <header className="topbar">
        <strong>RackLog</strong>
        {mandates && mandates.length > 0 && (
          <SelectField
            label="Bestand"
            hideLabel
            options={mandates.map((m) => ({ value: m.id, label: m.name }))}
            value={selected}
            onChange={select}
          />
        )}
        <Button variant="ghost" onClick={onLogout}>
          Abmelden
        </Button>
      </header>

      <main className="page">
        {error && <Notice variant="error">{error}</Notice>}
        {mandates === null && !error && <p className="muted">Lädt …</p>}
        {mandates?.length === 0 && <FirstMandate onCreated={mandateCreated} />}
        {selected !== null && <MaterialTypes key={selected} />}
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
    <Card title="Ersten Bestand anlegen">
      <form className="stack" onSubmit={submit}>
        <p className="muted">
          Ein Bestand ist ein getrenntes Inventar, zum Beispiel pro Verein oder Standort.
        </p>
        <TextField
          label="Name"
          value={name}
          onChange={setName}
          minLength={2}
          maxLength={100}
          required
        />
        {error && <Notice variant="error">{error}</Notice>}
        <Button type="submit" busy={busy}>
          Anlegen
        </Button>
      </form>
    </Card>
  )
}
