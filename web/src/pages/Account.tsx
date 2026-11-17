import { useState, type FormEvent } from 'react'
import { ApiError, changePassword, updateProfile } from '../api'
import { roleLabel } from '../format'
import { link, orgPath } from '../route'
import { useAccount } from '../session'
import {
  Avatar,
  Badge,
  Button,
  Card,
  List,
  ListItem,
  Notice,
  PageHeader,
  TextField,
  useSnackbar,
} from '../ui'
import './org/org.css'

/** The signed-in user's account: name, email, password and organizations. */
export function AccountPage() {
  const { me, signOut } = useAccount()
  const { user } = me

  return (
    <>
      <PageHeader title="Mein Konto" />

      <Card>
        <div className="account-identity">
          <Avatar name={user.name} size="xl" decorative />
          <div className="account-identity-text">
            <h2 className="account-identity-name">{user.name}</h2>
            <p className="account-identity-email">{user.email}</p>
            {user.is_instance_admin && (
              <span>
                <Badge variant="primary" icon="verified">
                  Administrator dieser Installation
                </Badge>
              </span>
            )}
          </div>
          <Button variant="tonal" icon="logout" onClick={signOut}>
            Abmelden
          </Button>
        </div>
      </Card>

      <ProfileForm />
      <PasswordForm />

      <Card
        title="Meine Organisationen"
        actions={
          me.organizations.length > 0 && (
            <Button variant="text" size="sm" href={link('/organisationen')}>
              Alle mit Kennzahlen
            </Button>
          )
        }
      >
        {me.organizations.length === 0 ? (
          <p className="muted">
            Du gehörst noch zu keiner Organisation.{' '}
            <a href={link('/organisationen')}>Organisation anlegen oder beitreten</a>
          </p>
        ) : (
          <List>
            {me.organizations.map((o) => (
              <ListItem
                key={o.id}
                href={link(orgPath(o.id, '/uebersicht'))}
                leading={<Avatar name={o.name} color={o.color} shape="square" decorative />}
                title={o.name}
                detail={roleLabel[o.role]}
              />
            ))}
          </List>
        )}
        {me.organizations.length > 0 && (
          <p className="muted md-body-medium">
            Verlassen kannst du eine Organisation auf ihrer Team-Seite.
          </p>
        )}
      </Card>
    </>
  )
}

function ProfileForm() {
  const { me, reload } = useAccount()
  const snackbar = useSnackbar()
  const [name, setName] = useState(me.user.name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  const unchanged = name.trim() === me.user.name

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(false)
    try {
      await updateProfile(name.trim())
      await reload()
      setName(name.trim())
      snackbar.show('Name gespeichert.')
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="Name" subtitle="So sehen dich die anderen Mitglieder, auch bei deinen Prüfungen.">
      <form className="stack" onSubmit={submit}>
        <div className="form-grid cols-2">
          <TextField
            label="Dein Name"
            value={name}
            onChange={setName}
            minLength={2}
            maxLength={100}
            required
            autoComplete="name"
          />
          <TextField
            label="E-Mail-Adresse"
            value={me.user.email}
            onChange={() => undefined}
            readOnly
            hint="Mit ihr meldest du dich an. Sie lässt sich nicht ändern."
            type="email"
          />
        </div>
        {error && <Notice variant="error">Der Name konnte nicht gespeichert werden.</Notice>}
        <div className="actions">
          <Button type="submit" busy={busy} disabled={unchanged || name.trim().length < 2} icon="check">
            Speichern
          </Button>
        </div>
      </form>
    </Card>
  )
}

function PasswordForm() {
  const { me } = useAccount()
  const snackbar = useSnackbar()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [wrongCurrent, setWrongCurrent] = useState(false)
  const [error, setError] = useState(false)
  const [triedSubmit, setTriedSubmit] = useState(false)

  const tooShort = next.length > 0 && next.length < 8
  const tooLong = new TextEncoder().encode(next).length > 72
  const mismatch = repeat.length > 0 && repeat !== next

  async function submit(event: FormEvent) {
    event.preventDefault()
    setTriedSubmit(true)
    if (tooShort || tooLong || next !== repeat || next.length === 0) return
    setBusy(true)
    setError(false)
    setWrongCurrent(false)
    try {
      await changePassword(current, next)
      setCurrent('')
      setNext('')
      setRepeat('')
      setTriedSubmit(false)
      snackbar.show('Passwort geändert. Andere Geräte werden innerhalb von 15 Minuten abgemeldet.')
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setWrongCurrent(true)
      else setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card
      title="Passwort"
      subtitle="Nach der Änderung werden deine anderen Geräte innerhalb von 15 Minuten abgemeldet. Dieses Gerät bleibt angemeldet."
    >
      <form className="stack" onSubmit={submit}>
        {/* Lets password managers attach the new password to the right account. */}
        <input type="text" name="username" autoComplete="username" value={me.user.email} readOnly hidden />
        <TextField
          label="Aktuelles Passwort"
          type="password"
          value={current}
          onChange={(value) => {
            setCurrent(value)
            setWrongCurrent(false)
          }}
          autoComplete="current-password"
          required
          error={wrongCurrent ? 'Das aktuelle Passwort stimmt nicht.' : undefined}
        />
        <div className="form-grid cols-2">
          <TextField
            label="Neues Passwort"
            type="password"
            value={next}
            onChange={setNext}
            autoComplete="new-password"
            required
            hint="Mindestens 8 Zeichen."
            error={
              tooShort && triedSubmit
                ? 'Mindestens 8 Zeichen.'
                : tooLong
                  ? 'Höchstens 72 Zeichen.'
                  : undefined
            }
          />
          <TextField
            label="Neues Passwort wiederholen"
            type="password"
            value={repeat}
            onChange={setRepeat}
            autoComplete="new-password"
            required
            error={mismatch && (triedSubmit || repeat.length >= next.length) ? 'Die Passwörter stimmen nicht überein.' : undefined}
          />
        </div>
        {error && <Notice variant="error">Das Passwort konnte nicht geändert werden.</Notice>}
        <div className="actions">
          <Button type="submit" busy={busy} icon="lock" disabled={!current || !next || !repeat}>
            Passwort ändern
          </Button>
        </div>
      </form>
    </Card>
  )
}
