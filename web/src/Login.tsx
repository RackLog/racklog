import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, getMe, login, lookupInvitation, lookupPlatformInvitation, register, registrationEnabled } from './api'
import { LandingInfo } from './landing/LandingInfo'
import { roleLabel } from './format'
import { navigate, orgPath } from './route'
import { isNative, serverUrl } from './server'
import type { InvitationInfo, PlatformInvitationInfo } from './types'
import { Button, ButtonGroup, Icon, Notice, TextField } from './ui'

export interface LoginProps {
  /** Token of an invitation link the user arrived with, or null. */
  invitation: string | null
  /** Token of a platform invitation link from the admin area, or null. */
  platformInvitation?: string | null
  onLoggedIn: () => void
  /** Opens the server choice. Only offered in the native app. */
  onChangeServer?: () => void
}

/**
 * The page for visitors who are not signed in: the sign-in form beside what
 * RackLog is. It also creates accounts: with an invitation the new user joins
 * that organization, with a platform invitation they register without one
 * (and choose on the next page), otherwise they start an organization of
 * their own (only where the installation allows open registration).
 */
export function Login({ invitation, platformInvitation = null, onLoggedIn, onChangeServer }: LoginProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [canRegister, setCanRegister] = useState(false)
  // undefined: still loading. null: the link is not valid any more.
  const [invite, setInvite] = useState<InvitationInfo | null | undefined>(undefined)
  const [platformInvite, setPlatformInvite] = useState<PlatformInvitationInfo | null | undefined>(undefined)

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
    if (platformInvitation) {
      lookupPlatformInvitation(platformInvitation).then(
        (info) => {
          if (cancelled) return
          setPlatformInvite(info)
          if (info) {
            setMode('register')
            if (info.email) setEmail(info.email)
          }
        },
        () => !cancelled && setPlatformInvite(null),
      )
    }
    return () => {
      cancelled = true
    }
  }, [invitation, platformInvitation])

  const invited = invitation !== null && !!invite
  const platformInvited = !invited && platformInvitation !== null && !!platformInvite
  const registering = mode === 'register' && (invited || platformInvited || canRegister)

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
            : platformInvited
              ? { platform_invitation_token: platformInvitation }
              : { organization_name: organization.trim() }),
        })
        // Registering has used the invitation up, so leave its link. Without
        // an organization the next page is the choice to create or join one.
        if (invited) navigate('/')
        else if (platformInvited) navigate('/organisationen', { replace: true })
        else {
          // A new organization of one's own: straight into its guided setup.
          const created = await getMe().catch(() => null)
          const first = created?.organizations[0]
          if (first) navigate(orgPath(first.id, '/start'), { replace: true })
        }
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

  const canSwitch = invited || platformInvited || canRegister

  return (
    <main className="login">
      <section className="login-hero" aria-hidden="true">
        <span className="login-mark">
          <Icon name="racklog" size={44} />
        </span>
        <p className="login-brand">RackLog</p>
        <p className="login-tagline">PSA erfassen, prüfen und dokumentieren</p>
      </section>

      <section className="login-panel">
        <form className="login-form" onSubmit={submit}>
          <header className="login-header">
            <h1>{registering ? 'Konto anlegen' : 'Anmelden'}</h1>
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
          {platformInvitation && platformInvite === null && (
            <Notice variant="error">
              Dieser Registrierungslink ist nicht mehr gültig. Bitte um einen neuen Link.
            </Notice>
          )}
          {platformInvited && (
            <Notice>
              Du bist zu RackLog eingeladen.{' '}
              {platformInvite.can_create_organizations
                ? 'Nach der Registrierung kannst du eine eigene Organisation anlegen oder einer beitreten.'
                : 'Nach der Registrierung trittst du mit einem Einladungslink einer Organisation bei.'}
            </Notice>
          )}
          {invited && (
            <Notice>
              Einladung zu „{invite.organization_name}“ als {roleLabel[invite.role]}
            </Notice>
          )}

          {registering && (
            <TextField
              label="Dein Name"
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
            placeholder={registering ? 'mindestens 8 Zeichen' : undefined}
            name="password"
            type="password"
            autoComplete={registering ? 'new-password' : 'current-password'}
            value={password}
            onChange={setPassword}
            minLength={registering ? 8 : undefined}
            maxLength={72}
            required
          />
          {registering && !invited && !platformInvited && (
            <TextField
              label="Name deiner Organisation"
              value={organization}
              onChange={setOrganization}
              minLength={2}
              maxLength={100}
              required
            />
          )}

          {error && <Notice variant="error">{error}</Notice>}

          <Button type="submit" busy={busy} trailingIcon="arrow-forward">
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

      <LandingInfo />
    </main>
  )
}
