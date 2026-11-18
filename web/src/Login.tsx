import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, login, lookupInvitation, register, registrationEnabled } from './api'
import { roleLabel } from './format'
import { navigate } from './route'
import { isNative, serverUrl } from './server'
import type { InvitationInfo } from './types'
import { Button, ButtonGroup, Icon, Notice, TextField } from './ui'

export interface LoginProps {
  /** Token of an invitation link the user arrived with, or null. */
  invitation: string | null
  onLoggedIn: () => void
  /** Opens the server choice. Only offered in the native app. */
  onChangeServer?: () => void
}

/**
 * Sign-in screen. It also creates accounts: with an invitation the new user
 * joins that organization, otherwise they start an organization of their own
 * (only where the installation allows open registration).
 */
export function Login({ invitation, onLoggedIn, onChangeServer }: LoginProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [canRegister, setCanRegister] = useState(false)
  // undefined: still loading. null: the link is not valid any more.
  const [invite, setInvite] = useState<InvitationInfo | null | undefined>(undefined)

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [organization, setOrganization] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    registrationEnabled().then((enabled) => !cancelled && setCanRegister(enabled))
    if (invitation) {
      lookupInvitation(invitation).then((info) => {
        if (cancelled) return
        setInvite(info)
        if (info) {
          setMode('register')
          setEmail(info.email)
        }
      })
    }
    return () => {
      cancelled = true
    }
  }, [invitation])

  const invited = invitation !== null && !!invite
  const registering = mode === 'register' && (invited || canRegister)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (registering) {
        await register({
          email,
          name: name.trim(),
          password,
          ...(invited
            ? { invitation_token: invitation }
            : { organization_name: organization.trim() }),
        })
        // Registering has used the invitation up, so leave its link.
        if (invited) navigate('/')
      } else {
        // An invitation is accepted after signing in, see Home.
        await login(email, password)
      }
      onLoggedIn()
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0
      setError(
        status === 401
          ? 'E-Mail-Adresse oder Passwort ist falsch.'
          : status === 409
            ? 'Zu dieser E-Mail-Adresse gibt es schon ein Konto. Melde dich damit an.'
            : status === 404
              ? 'Diese Einladung ist nicht mehr gültig.'
              : status === 400
                ? 'Bitte prüfe deine Angaben. Das Passwort braucht mindestens 8 Zeichen.'
                : 'Der Server ist nicht erreichbar. Bitte später erneut versuchen.',
      )
    } finally {
      setBusy(false)
    }
  }

  const canSwitch = invited || canRegister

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
            <h1>{registering ? 'Konto anlegen' : 'Anmelden'}</h1>
            <p className="muted">
              {registering ? 'Willkommen bei RackLog.' : 'Schön, dass du wieder da bist.'}
            </p>
          </header>

          {canSwitch && (
            <ButtonGroup
              label="Anmelden oder Konto anlegen"
              fullWidth
              options={[
                { value: 'login', label: 'Anmelden' },
                { value: 'register', label: 'Neues Konto' },
              ]}
              value={registering ? 'register' : 'login'}
              onChange={(next) => {
                setMode(next)
                setError(null)
              }}
            />
          )}

          {invitation && invite === null && (
            <Notice variant="error">
              Diese Einladung ist nicht mehr gültig. Bitte um einen neuen Link.
            </Notice>
          )}
          {invited && (
            <Notice>
              Du bist eingeladen, „{invite.organization_name}“ als {roleLabel[invite.role]}{' '}
              beizutreten.{' '}
              {registering
                ? 'Lege dafür ein Konto an.'
                : 'Melde dich an, um die Einladung anzunehmen.'}
            </Notice>
          )}

          {registering && (
            <TextField
              label="Dein Name"
              hint="Er steht später bei den Prüfungen, die du erfasst."
              name="name"
              autoComplete="name"
              value={name}
              onChange={setName}
              minLength={2}
              maxLength={100}
              required
            />
          )}
          <TextField
            label="E-Mail-Adresse"
            name="email"
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            value={email}
            onChange={setEmail}
            required
          />
          <TextField
            label="Passwort"
            hint={registering ? 'Mindestens 8 Zeichen.' : undefined}
            name="password"
            type="password"
            autoComplete={registering ? 'new-password' : 'current-password'}
            value={password}
            onChange={setPassword}
            minLength={registering ? 8 : undefined}
            maxLength={72}
            required
          />
          {registering && !invited && (
            <TextField
              label="Name deiner Organisation"
              hint="Zum Beispiel dein Verein, deine Halle oder deine Firma."
              value={organization}
              onChange={setOrganization}
              minLength={2}
              maxLength={100}
              required
            />
          )}

          {error && <Notice variant="error">{error}</Notice>}

          <Button type="submit" size="lg" busy={busy} trailingIcon="arrow-forward">
            {registering ? 'Konto anlegen' : 'Anmelden'}
          </Button>
          {isNative() && onChangeServer && (
            <p className="login-server muted">
              Server: {serverUrl().replace(/^https?:\/\//, '')}{' '}
              <Button variant="text" size="sm" onClick={onChangeServer}>
                Ändern
              </Button>
            </p>
          )}
        </form>
      </section>
    </main>
  )
}
