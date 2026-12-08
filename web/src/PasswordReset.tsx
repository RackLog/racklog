import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, lookupPasswordReset, resetPassword } from './api'
import { Button, Icon, LoadingIndicator, Notice, TextField } from './ui'

type Lookup =
  | { state: 'loading' }
  | { state: 'invalid' }
  | { state: 'found'; email: string; name: string }
  | { state: 'saved'; email: string }

/**
 * Sets a new password with a one-time link from the admin area
 * (#/passwort/:token). Shown whether or not someone is signed in; onDone
 * leaves the page, to the login or to the app.
 */
export function PasswordReset({ token, onDone }: { token: string; onDone: () => void }) {
  const [lookup, setLookup] = useState<Lookup>({ state: 'loading' })
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    lookupPasswordReset(token).then(
      (info) => !cancelled && setLookup(info ? { state: 'found', ...info } : { state: 'invalid' }),
      () => !cancelled && setLookup({ state: 'invalid' }),
    )
    return () => {
      cancelled = true
    }
  }, [token])

  const mismatch = repeat !== '' && repeat !== password

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (lookup.state !== 'found' || mismatch) return
    setBusy(true)
    setError(null)
    try {
      await resetPassword(token, password)
      setLookup({ state: 'saved', email: lookup.email })
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0
      setError(
        status === 400
          ? 'Das Passwort braucht mindestens 8 Zeichen.'
          : status === 404 || status === 410
            ? 'Dieser Link ist nicht mehr gültig. Bitte um einen neuen.'
            : 'Das Passwort konnte nicht gespeichert werden. Bitte später erneut versuchen.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login password-reset">
      <section className="login-hero login-hero-alone" aria-hidden="true">
        <span className="login-mark">
          <Icon name="racklog" size={44} />
        </span>
        <p className="login-brand">RackLog</p>
        <p className="login-tagline">PSA erfassen, prüfen und dokumentieren</p>
      </section>

      <section className="login-panel">
        {lookup.state === 'loading' ? (
          <LoadingIndicator label="Link wird geprüft" />
        ) : lookup.state === 'invalid' ? (
          <div className="login-form">
            <header className="login-header">
              <h1>Link nicht mehr gültig</h1>
            </header>
            <Notice variant="error">
              Dieser Link zum Passwort setzen ist unbekannt, schon benutzt oder abgelaufen. Bitte
              einen Administrator um einen neuen.
            </Notice>
            <Button variant="tonal" onClick={onDone}>
              Weiter zu RackLog
            </Button>
          </div>
        ) : lookup.state === 'saved' ? (
          <div className="login-form">
            <header className="login-header">
              <h1>Passwort gespeichert</h1>
            </header>
            <Notice variant="success">
              Melde dich ab jetzt mit {lookup.email} und dem neuen Passwort an.
            </Notice>
            <Button onClick={onDone} trailingIcon="arrow-forward">
              Weiter zu RackLog
            </Button>
          </div>
        ) : (
          <form className="login-form" onSubmit={submit}>
            <header className="login-header">
              <h1>Passwort neu setzen</h1>
              <p className="muted">
                Für {lookup.name} ({lookup.email})
              </p>
            </header>
            {/* Lets password managers store the new password for this account. */}
            <input type="hidden" name="username" autoComplete="username" value={lookup.email} />
            <TextField
              label="Neues Passwort"
              placeholder="mindestens 8 Zeichen"
              name="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={setPassword}
              minLength={8}
              maxLength={72}
              required
            />
            <TextField
              label="Passwort wiederholen"
              name="password-repeat"
              type="password"
              autoComplete="new-password"
              value={repeat}
              onChange={setRepeat}
              error={mismatch ? 'Die Passwörter stimmen nicht überein.' : undefined}
              maxLength={72}
              required
            />
            {error && <Notice variant="error">{error}</Notice>}
            <Button type="submit" busy={busy} disabled={mismatch} trailingIcon="arrow-forward">
              Passwort speichern
            </Button>
            <Button variant="text" onClick={onDone} disabled={busy}>
              Abbrechen
            </Button>
          </form>
        )}
      </section>
    </main>
  )
}
