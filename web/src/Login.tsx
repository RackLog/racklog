import { useState, type FormEvent } from 'react'
import { ApiError, login } from './api'
import { Button, Card, Notice, TextField } from './ui'

export function Login({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await login(username, password)
      onLoggedIn()
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? 'Benutzername oder Passwort ist falsch.'
          : 'Der Server ist nicht erreichbar. Bitte später erneut versuchen.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login">
      <Card>
        <form className="stack" onSubmit={submit}>
          <h1>RackLog</h1>
          <p className="muted">PSA erfassen, prüfen und dokumentieren</p>

          <TextField
            label="Benutzername"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            value={username}
            onChange={setUsername}
            required
          />
          <TextField
            label="Passwort"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={setPassword}
            required
          />

          {error && <Notice variant="error">{error}</Notice>}

          <Button type="submit" busy={busy}>
            {busy ? 'Anmelden …' : 'Anmelden'}
          </Button>
        </form>
      </Card>
    </main>
  )
}
