import { useState, type FormEvent } from 'react'
import { isRackLogServer, normalizeServerUrl, serverUrl } from './server'
import { Button, Icon, Notice, TextField } from './ui'

export interface ServerSetupProps {
  onChosen: (url: string) => void
  /** Shown when the user came here to change an existing choice. */
  onCancel?: () => void
}

/**
 * Asks which RackLog server the native app talks to. The browser never sees
 * this: there the app is served by its server.
 */
export function ServerSetup({ onChosen, onCancel }: ServerSetupProps) {
  const [address, setAddress] = useState(serverUrl())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const url = normalizeServerUrl(address)
    if (!url) {
      setError('Das ist keine gültige Adresse.')
      return
    }
    setBusy(true)
    setError(null)
    if (await isRackLogServer(url)) {
      onChosen(url)
    } else {
      setError(
        'Unter dieser Adresse antwortet kein RackLog-Server. Prüfe die Adresse und deine Verbindung.',
      )
      setBusy(false)
    }
  }

  return (
    <main className="login">
      <section className="login-hero" aria-hidden="true">
        <span className="login-mark">
          <Icon name="verified" size={44} />
        </span>
        <p className="login-brand">RackLog</p>
        <p className="login-tagline">PSA erfassen, prüfen und dokumentieren</p>
      </section>

      <section className="login-panel">
        <form className="login-form" onSubmit={submit}>
          <header className="login-header">
            <h1>Server wählen</h1>
            <p className="muted">
              Gib die Adresse ein, unter der du RackLog sonst im Browser öffnest.
            </p>
          </header>

          <TextField
            label="Adresse des Servers"
            // Not type="url": that would refuse an address typed without "https://".
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="racklog.example.org"
            autoComplete="url"
            value={address}
            onChange={setAddress}
            autoFocus
            required
          />

          {error && <Notice variant="error">{error}</Notice>}

          <Button type="submit" size="lg" busy={busy} trailingIcon="arrow-forward">
            Verbinden
          </Button>
          {onCancel && (
            <Button variant="text" onClick={onCancel} disabled={busy}>
              Abbrechen
            </Button>
          )}
        </form>
      </section>
    </main>
  )
}
