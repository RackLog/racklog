import { useCallback, useEffect, useState } from 'react'
import {
  createPasswordLink,
  deleteAdminUser,
  errorBody,
  explainAdminError,
  listAdminUsers,
  passwordLinkUrl,
  setUserRights,
  userAction,
} from '../../adminApi'
import { ApiError } from '../../api'
import { formatDate, roleLabel } from '../../format'
import { useAccount } from '../../session'
import type { AdminUser, UserRights } from '../../types'
import {
  Avatar,
  Badge,
  Button,
  ConfirmDialog,
  List,
  ListItem,
  Modal,
  Notice,
  Skeleton,
  Switch,
  TextField,
  useSnackbar,
} from '../../ui'
import { LoadError } from '../org/LoadError'

/** All users of the instance, searchable, with their rights and actions. */
export function AdminUsers({ full }: { full: boolean }) {
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [users, setUsers] = useState<AdminUser[] | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const [version, setVersion] = useState(0)
  const [openId, setOpenId] = useState<number | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 250)
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    let cancelled = false
    listAdminUsers(debounced)
      .then((list) => {
        if (cancelled) return
        setUsers(list)
        setFailed(false)
      })
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [debounced, version])

  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const open = users?.find((u) => u.id === openId) ?? null

  return (
    <>
      <div className="admin-toolbar">
        <TextField label="Name oder E-Mail suchen" icon="search" value={query} onChange={setQuery} type="search" />
      </div>
      {failed && <LoadError onRetry={reload}>Die Nutzer konnten nicht geladen werden.</LoadError>}
      {users === undefined ? (
        !failed && <Skeleton lines={5} />
      ) : users.length === 0 ? (
        <p className="admin-none">Niemand gefunden.</p>
      ) : (
        <List>
          {users.map((u) => (
            <ListItem
              key={u.id}
              leading={<Avatar name={u.name} size="sm" decorative />}
              title={
                <>
                  {u.name}
                  <UserBadges user={u} />
                </>
              }
              detail={`${u.email} · ${u.organizations} ${u.organizations === 1 ? 'Organisation' : 'Organisationen'}`}
              actions={
                <Button variant="text" size="sm" onClick={() => setOpenId(u.id)}>
                  Verwalten
                </Button>
              }
            />
          ))}
        </List>
      )}
      {open && <UserDialog user={open} full={full} onClose={() => setOpenId(null)} onChanged={reload} />}
    </>
  )
}

function UserBadges({ user }: { user: AdminUser }) {
  return (
    <span className="admin-badges">
      {user.is_instance_admin && <Badge variant="primary" icon="shield">Admin</Badge>}
      {!user.is_instance_admin && user.is_user_manager && <Badge variant="primary" icon="verified">Nutzerverwaltung</Badge>}
      {user.disabled_at && <Badge variant="danger" icon="block">Gesperrt</Badge>}
    </span>
  )
}

const rightsOf = (u: AdminUser): UserRights => ({
  is_instance_admin: u.is_instance_admin,
  is_user_manager: u.is_user_manager,
  can_create_organizations: u.can_create_organizations,
  max_organizations: u.max_organizations,
})

type Pending = 'logout' | 'disable' | 'enable' | 'delete' | 'self-rights' | null

interface UserDialogProps {
  user: AdminUser
  full: boolean
  onClose: () => void
  onChanged: () => void
}

function UserDialog({ user, full, onClose, onChanged }: UserDialogProps) {
  const { me, reload: reloadMe } = useAccount()
  const snackbar = useSnackbar()
  const self = user.id === me.user.id
  const [rights, setRights] = useState<UserRights>(() => rightsOf(user))
  const [maxText, setMaxText] = useState(user.max_organizations === null ? '' : String(user.max_organizations))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending>(null)
  const [pendingError, setPendingError] = useState<string | null>(null)
  const [resetLink, setResetLink] = useState<{ url: string; expires: string } | null>(null)

  const maxValue = maxText.trim() === '' ? null : Number(maxText)
  const maxInvalid = maxValue !== null && (!Number.isInteger(maxValue) || maxValue < 0)
  const next: UserRights = { ...rights, max_organizations: maxInvalid ? rights.max_organizations : maxValue }
  const before = rightsOf(user)
  const changed = JSON.stringify(next) !== JSON.stringify(before)

  async function save(confirmSelf: boolean) {
    setBusy(true)
    setError(null)
    setPendingError(null)
    try {
      await setUserRights(user.id, confirmSelf ? { ...next, confirm_self: true } : next)
      snackbar.show(`Rechte von ${user.name} gespeichert.`)
      setPending(null)
      onChanged()
      if (self) await reloadMe()
    } catch (err) {
      const text = explainAdminError(err, 'Die Rechte konnten nicht gespeichert werden.')
      if (pending) setPendingError(text)
      else setError(text)
    } finally {
      setBusy(false)
    }
  }

  async function run(action: Exclude<Pending, 'self-rights' | null>) {
    setBusy(true)
    setPendingError(null)
    try {
      if (action === 'delete') {
        await deleteAdminUser(user.id)
        snackbar.show(`${user.name} wurde gelöscht.`)
        onChanged()
        onClose()
        return
      }
      await userAction(user.id, action)
      snackbar.show(
        action === 'logout'
          ? `${user.name} wurde auf allen Geräten abgemeldet.`
          : action === 'disable'
            ? `${user.name} ist gesperrt.`
            : `${user.name} ist wieder freigeschaltet.`,
      )
      setPending(null)
      onChanged()
    } catch (err) {
      setPendingError(explainDelete(err))
    } finally {
      setBusy(false)
    }
  }

  async function passwordLink() {
    setBusy(true)
    setError(null)
    try {
      const result = await createPasswordLink(user.id)
      setResetLink({ url: passwordLinkUrl(result.token), expires: result.expires_at })
      onChanged()
    } catch (err) {
      setError(explainAdminError(err, 'Der Link konnte nicht erzeugt werden.'))
    } finally {
      setBusy(false)
    }
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      snackbar.show('Link kopiert.')
    } catch {
      // The link stays selectable.
    }
  }

  return (
    <Modal
      open
      wide
      title={user.name}
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            Schließen
          </Button>
          <Button
            disabled={!changed || maxInvalid}
            busy={busy && pending === null}
            onClick={() => (self ? setPending('self-rights') : void save(false))}
          >
            Rechte speichern
          </Button>
        </>
      }
    >
      <div className="admin-detail">
        <p className="admin-muted">
          {user.email} · seit {formatDate(user.created_at)} · zuletzt angemeldet{' '}
          {user.last_login_at ? formatDate(user.last_login_at) : 'nie'}
          <br />
          {user.organizations} Organisationen, davon {user.owned_organizations} als Inhaber
          {user.highest_role && ` · höchste Rolle ${roleLabel[user.highest_role]}`}
          {user.disabled_at && ` · gesperrt seit ${formatDate(user.disabled_at)}`}
        </p>
        {self && <Notice variant="info">Das bist du. Änderungen an deinen eigenen Rechten musst du bestätigen.</Notice>}

        <h3 className="admin-head">Rechte</h3>
        {full && (
          <>
            <Switch
              label="Instanz-Administrator"
              hint="Volle Verwaltung dieser Instanz, einschließlich Einstellungen und Löschen."
              checked={rights.is_instance_admin}
              onChange={(v) => setRights({ ...rights, is_instance_admin: v })}
            />
            <Switch
              label="Nutzerverwaltung"
              hint="Nutzer, Plattform-Einladungen, Organisationsliste und Protokoll."
              checked={rights.is_user_manager}
              onChange={(v) => setRights({ ...rights, is_user_manager: v })}
            />
          </>
        )}
        <Switch
          label="Darf Organisationen anlegen"
          checked={rights.can_create_organizations}
          onChange={(v) => setRights({ ...rights, can_create_organizations: v })}
        />
        <TextField
          label="Höchstens eigene Organisationen"
          hint="Leer lassen für kein Limit."
          inputMode="numeric"
          value={maxText}
          onChange={setMaxText}
          error={maxInvalid ? 'Eine ganze Zahl ab 0 oder leer.' : undefined}
        />
        {error && <Notice variant="error">{error}</Notice>}

        <h3 className="admin-head">Zugang</h3>
        {resetLink ? (
          <Notice variant="success">
            <span className="admin-detail">
              <span>Passwort-Link, gültig bis {formatDate(resetLink.expires)}. Du siehst ihn nur jetzt.</span>
              <code className="admin-code">{resetLink.url}</code>
              <span>
                <Button variant="tonal" size="sm" icon="content-copy" onClick={() => void copy(resetLink.url)}>
                  Link kopieren
                </Button>
              </span>
            </span>
          </Notice>
        ) : null}
        <div className="admin-actions">
          <Button variant="tonal" size="sm" icon="lock" onClick={() => void passwordLink()} disabled={busy}>
            Passwort-Link erzeugen
          </Button>
          <Button variant="tonal" size="sm" icon="logout" onClick={() => setPending('logout')} disabled={busy}>
            Überall abmelden
          </Button>
          {user.disabled_at ? (
            <Button variant="tonal" size="sm" icon="check-circle" onClick={() => setPending('enable')} disabled={busy}>
              Entsperren
            </Button>
          ) : (
            !self && (
              <Button variant="outlined" size="sm" icon="block" onClick={() => setPending('disable')} disabled={busy}>
                Sperren
              </Button>
            )
          )}
          {full && !self && (
            <Button variant="outlined" size="sm" icon="delete" onClick={() => setPending('delete')} disabled={busy}>
              Löschen
            </Button>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={pending !== null}
        title={pendingTitle(pending, user.name)}
        confirmLabel={pendingLabel(pending)}
        danger={pending === 'delete' || pending === 'disable' || pending === 'self-rights'}
        busy={busy}
        error={pendingError}
        onConfirm={() => {
          if (pending === 'self-rights') void save(true)
          else if (pending) void run(pending)
        }}
        onCancel={() => {
          setPending(null)
          setPendingError(null)
        }}
      >
        {pendingText(pending, user)}
      </ConfirmDialog>
    </Modal>
  )
}

/** For deleting a user who still owns organizations, name them. */
function explainDelete(err: unknown): string {
  if (err instanceof ApiError && err.status === 409) {
    const body = errorBody<{ error?: string; organizations?: { id: number; name: string }[] }>(err)
    if (body?.organizations?.length) {
      const names = body.organizations.map((o) => `„${o.name}“`).join(', ')
      return `Erst einen anderen Inhaber setzen oder die Organisation löschen: ${names}.`
    }
  }
  return explainAdminError(err)
}

function pendingTitle(p: Pending, name: string): string {
  switch (p) {
    case 'logout':
      return `${name} überall abmelden?`
    case 'disable':
      return `${name} sperren?`
    case 'enable':
      return `${name} entsperren?`
    case 'delete':
      return `${name} löschen?`
    case 'self-rights':
      return 'Eigene Rechte ändern?'
    default:
      return ''
  }
}

function pendingLabel(p: Pending): string {
  switch (p) {
    case 'logout':
      return 'Abmelden'
    case 'disable':
      return 'Sperren'
    case 'enable':
      return 'Entsperren'
    case 'delete':
      return 'Endgültig löschen'
    default:
      return 'Ändern'
  }
}

function pendingText(p: Pending, user: AdminUser): string {
  switch (p) {
    case 'logout':
      return 'Alle Sitzungen enden sofort; auf jedem Gerät ist eine neue Anmeldung nötig.'
    case 'disable':
      return 'Die Person wird abgemeldet und kann sich nicht mehr anmelden, bis du sie entsperrst. Ihre Daten bleiben erhalten.'
    case 'enable':
      return 'Die Person kann sich wieder anmelden.'
    case 'delete':
      return `Das Konto ${user.email} wird gelöscht und kann nicht wiederhergestellt werden. Erfasste Prüfungen bleiben in den Organisationen erhalten.`
    case 'self-rights':
      return 'Du änderst deine eigenen Rechte. Nimmst du dir Verwaltungsrechte, verlierst du sofort den Zugang zu diesen Bereichen.'
    default:
      return ''
  }
}
