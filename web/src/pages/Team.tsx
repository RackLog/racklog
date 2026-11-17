import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import {
  ApiError,
  createInvitation,
  deleteInvitation,
  listInvitations,
  listMembers,
  removeMember,
  updateMemberRole,
} from '../api'
import { formatDate, roleDescription, roleLabel } from '../format'
import { navigate, useRouteQuery } from '../route'
import { useSession } from '../session'
import type { Invitation, Member, Role } from '../types'
import {
  Avatar,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Icon,
  IconButton,
  List,
  ListItem,
  Modal,
  Notice,
  PageHeader,
  SelectField,
  Skeleton,
  TextField,
  useSnackbar,
} from '../ui'
import { LoadError } from './org/LoadError'
import { formatRemaining, plural } from './org/text'
import { useLoad } from './org/useLoad'
import './org/org.css'

const ROLES: Role[] = ['owner', 'admin', 'inspector', 'viewer']

const invitationLink = (token: string): string =>
  `${location.origin}${location.pathname}#/einladung/${token}`

/** Explains why the server refused a change to a membership. */
function explain(err: unknown): string {
  if (err instanceof ApiError && err.status === 409) {
    return 'Eine Organisation braucht mindestens einen Inhaber. Ernenne zuerst jemand anderen zum Inhaber.'
  }
  if (err instanceof ApiError && err.status === 403) {
    return 'Dafür reicht deine Rolle nicht aus.'
  }
  return 'Die Änderung konnte nicht gespeichert werden.'
}

interface TeamData {
  members: Member[]
  invitations: Invitation[]
}

const loadTeam = async (): Promise<TeamData> => {
  const [members, invitations] = await Promise.all([listMembers(), listInvitations()])
  return { members, invitations }
}

/**
 * The people of the organization. Admins manage members and invitations
 * here; everyone sees their own role, what it allows, and can leave.
 */
export function Team() {
  const { organization, can, path } = useSession()
  const isAdmin = can('admin')
  const query = useRouteQuery()
  const [inviting, setInviting] = useState(() => isAdmin && new URLSearchParams(query).has('einladen'))

  // Drop "?einladen=1" so the dialog does not open again on the way back.
  useEffect(() => {
    if (new URLSearchParams(query).has('einladen')) navigate(path('/team'), { replace: true })
  }, [query, path])

  return (
    <>
      <PageHeader
        title="Team"
        subtitle={organization.name}
        actions={
          isAdmin && (
            <Button icon="person-add" onClick={() => setInviting(true)}>
              Einladen
            </Button>
          )
        }
      />
      {isAdmin ? (
        <AdminTeam inviting={inviting} onInvitingChange={setInviting} />
      ) : (
        <>
          <YourRole />
          <LeaveCard />
        </>
      )}
    </>
  )
}

function YourRole() {
  const { me, organization } = useSession()
  return (
    <Card title="Deine Rolle">
      <div className="role-summary">
        <Avatar name={me.user.name} size="lg" decorative />
        <p>
          Du bist hier <strong>{roleLabel[organization.role]}</strong>.{' '}
          <span className="muted">
            Mitglieder und Einladungen verwalten die Admins und Inhaber dieser Organisation.
          </span>
        </p>
      </div>
      <dl className="team-roles">
        {ROLES.map((role) => (
          <div key={role} className={role === organization.role ? 'is-current' : undefined}>
            <dt>
              {roleLabel[role]}
              {role === organization.role && <span className="visually-hidden"> (deine Rolle)</span>}
            </dt>
            <dd>{roleDescription[role]}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}

/** Leaving, for everyone. The last owner is refused by the server. */
function LeaveCard() {
  const { me, organization, reload } = useSession()
  const snackbar = useSnackbar()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function leave() {
    setBusy(true)
    setError(null)
    try {
      await removeMember(me.user.id)
      navigate('/organisationen', { replace: true })
      await reload()
      snackbar.show(`Du hast „${organization.name}“ verlassen.`)
    } catch (err) {
      setError(explain(err))
      setBusy(false)
    }
  }

  return (
    <Card title="Organisation verlassen">
      <p className="muted">
        Du verlierst den Zugriff auf das Material und die Prüfungen von „{organization.name}“.
        Deine erfassten Prüfungen bleiben erhalten. Zurück kommst du nur mit einer neuen Einladung.
      </p>
      <div className="actions">
        <Button variant="outlined" icon="logout" onClick={() => setConfirming(true)}>
          Organisation verlassen
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        title="Organisation verlassen?"
        confirmLabel="Verlassen"
        danger
        busy={busy}
        error={error}
        onConfirm={() => void leave()}
        onCancel={() => {
          setConfirming(false)
          setError(null)
        }}
      >
        Du verlierst den Zugriff auf „{organization.name}“. Zurück kommst du nur mit einer neuen
        Einladung.
      </ConfirmDialog>
    </Card>
  )
}

interface AdminTeamProps {
  inviting: boolean
  onInvitingChange: (open: boolean) => void
}

function AdminTeam({ inviting, onInvitingChange }: AdminTeamProps) {
  const { me, organization, can, reload } = useSession()
  const isOwner = can('owner')
  const snackbar = useSnackbar()
  const { data, failed, retry } = useLoad(loadTeam)

  const [removing, setRemoving] = useState<Member | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [removeError, setRemoveError] = useState<string | null>(null)

  // Admins may hand out every role except owner; owners may hand out all.
  const assignable: Role[] = isOwner ? ROLES : ROLES.filter((r) => r !== 'owner')

  async function changeRole(member: Member, role: Role) {
    if (role === member.role) return
    setBusy(true)
    setError(null)
    try {
      await updateMemberRole(member.user_id, role)
      // Changing your own role changes what you may see.
      if (member.user_id === me.user.id) await reload()
      retry()
      snackbar.show(
        member.user_id === me.user.id
          ? `Du bist jetzt ${roleLabel[role]}.`
          : `${member.name} ist jetzt ${roleLabel[role]}.`,
      )
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy(false)
    }
  }

  async function confirmRemove() {
    if (!removing) return
    setBusy(true)
    setRemoveError(null)
    try {
      await removeMember(removing.user_id)
      snackbar.show(`${removing.name} wurde entfernt.`)
      setRemoving(null)
      retry()
    } catch (err) {
      setRemoveError(explain(err))
    } finally {
      setBusy(false)
    }
  }

  async function withdraw(invitation: Invitation) {
    setError(null)
    try {
      await deleteInvitation(invitation.id)
      snackbar.show('Einladung zurückgezogen.')
      retry()
    } catch (err) {
      setError(explain(err))
    }
  }

  const members = data?.members
  // Owners first, then by name; yourself at the very top.
  const sorted = members
    ? [...members].sort(
        (a, b) =>
          Number(b.user_id === me.user.id) - Number(a.user_id === me.user.id) ||
          ROLES.indexOf(a.role) - ROLES.indexOf(b.role) ||
          a.name.localeCompare(b.name, 'de'),
      )
    : undefined

  return (
    <>
      {failed && (
        <LoadError onRetry={retry}>Mitglieder und Einladungen konnten nicht geladen werden.</LoadError>
      )}
      {error && <Notice variant="error">{error}</Notice>}

      <Card
        title="Mitglieder"
        subtitle={members ? plural(members.length, 'Person', 'Personen') : undefined}
      >
        {sorted === undefined ? (
          !failed && <MemberSkeleton />
        ) : (
          <List>
            {sorted.map((member) => {
              const self = member.user_id === me.user.id
              // Only owners may change or remove owners.
              const locked = member.role === 'owner' && !isOwner
              return (
                <ListItem
                  key={member.user_id}
                  leading={<Avatar name={member.name} decorative />}
                  title={
                    <>
                      {member.name} {self && <Badge variant="primary">Du</Badge>}
                    </>
                  }
                  detail={`${member.email} · seit ${formatDate(member.joined_at)}`}
                  actions={
                    <span className="team-member-role">
                      {locked ? (
                        <Badge icon="shield">{roleLabel[member.role]}</Badge>
                      ) : (
                        <SelectField
                          label={self ? 'Deine Rolle' : `Rolle von ${member.name}`}
                          hideLabel
                          options={assignable.map((role) => ({ value: role, label: roleLabel[role] }))}
                          value={member.role}
                          onChange={(role) => void changeRole(member, role)}
                          disabled={busy}
                        />
                      )}
                      {!self && !locked && (
                        <IconButton
                          icon="person-remove"
                          label={`${member.name} entfernen`}
                          onClick={() => setRemoving(member)}
                          disabled={busy}
                        />
                      )}
                    </span>
                  }
                />
              )
            })}
          </List>
        )}
      </Card>

      <Card
        title="Offene Einladungen"
        subtitle="Jeder Link gilt einmal und 14 Tage lang. Er wird nur beim Anlegen angezeigt."
        actions={
          <Button variant="tonal" size="sm" icon="person-add" onClick={() => onInvitingChange(true)}>
            Einladen
          </Button>
        }
      >
        {data === undefined ? (
          !failed && <Skeleton lines={2} />
        ) : data.invitations.length === 0 ? (
          <p className="muted">Keine offenen Einladungen.</p>
        ) : (
          <List>
            {data.invitations.map((invitation) => (
              <ListItem
                key={invitation.id}
                leading={
                  <span className="list-icon">
                    <Icon name="mail" />
                  </span>
                }
                title={
                  <>
                    {invitation.email || 'Ohne Notiz'} <Badge>{roleLabel[invitation.role]}</Badge>
                  </>
                }
                detail={`${formatRemaining(invitation.expires_at)}, bis ${formatDate(invitation.expires_at)}`}
                actions={
                  <Button
                    variant="text"
                    size="sm"
                    icon="close"
                    onClick={() => void withdraw(invitation)}
                    aria-label={`Einladung ${invitation.email || 'ohne Notiz'} zurückziehen`}
                  >
                    Zurückziehen
                  </Button>
                }
              />
            ))}
          </List>
        )}
      </Card>

      <LeaveCard />

      {inviting && (
        <InviteDialog
          roles={assignable.filter((role) => role !== 'owner')}
          onClose={(created) => {
            onInvitingChange(false)
            if (created) retry()
          }}
        />
      )}

      <ConfirmDialog
        open={removing !== null}
        title="Mitglied entfernen?"
        confirmLabel="Entfernen"
        danger
        busy={busy}
        error={removeError}
        onConfirm={() => void confirmRemove()}
        onCancel={() => {
          setRemoving(null)
          setRemoveError(null)
        }}
      >
        {removing?.name ?? ''} verliert den Zugriff auf „{organization.name}“. Erfasste Prüfungen
        bleiben erhalten.
      </ConfirmDialog>
    </>
  )
}

function MemberSkeleton() {
  return (
    <div className="stack" aria-busy="true" aria-label="Mitglieder werden geladen">
      {Array.from({ length: 3 }, (_, i) => (
        <span key={i} className="actions">
          <Skeleton shape="circle" />
          <span style={{ flex: 1 }}>
            <Skeleton lines={2} />
          </span>
        </span>
      ))}
    </div>
  )
}

interface InviteDialogProps {
  roles: Role[]
  /** `created` tells whether an invitation was made. */
  onClose: (created: boolean) => void
}

function InviteDialog({ roles, onClose }: InviteDialogProps) {
  const { organization } = useSession()
  const formId = useId()
  const [role, setRole] = useState<Role>('inspector')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [created, setCreated] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const canShare = typeof navigator.share === 'function'
  const rolesRef = useRef<HTMLFieldSetElement>(null)

  // The dialog focuses its first field; in a radio group that should be the
  // chosen role, or Space would pick another one.
  useEffect(() => {
    rolesRef.current?.querySelector<HTMLInputElement>('input:checked')?.focus()
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(false)
    try {
      const invitation = await createInvitation(role, email.trim())
      setCreated(invitationLink(invitation.token ?? ''))
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    if (!created) return
    try {
      await navigator.clipboard.writeText(created)
      setCopied(true)
    } catch {
      // Clipboard access can be denied; the link stays selectable.
    }
  }

  async function share() {
    if (!created) return
    try {
      await navigator.share({
        title: `Einladung zu ${organization.name}`,
        text: `Du bist eingeladen, „${organization.name}“ in RackLog als ${roleLabel[role]} beizutreten.`,
        url: created,
      })
    } catch {
      // Cancelled by the user, or sharing is not allowed here.
    }
  }

  if (created) {
    return (
      <Modal
        open
        title="Einladungslink"
        onClose={() => onClose(true)}
        footer={<Button onClick={() => onClose(true)}>Fertig</Button>}
      >
        <Notice variant="success">
          Einladung als <strong>{roleLabel[role]}</strong> angelegt.
        </Notice>
        <p>
          Schick diesen Link der Person, die du einladen willst. Er gilt 14 Tage und nur einmal. Du
          siehst ihn nur jetzt.
        </p>
        <div className="invite-link">
          <code>{created}</code>
          <div className="actions">
            <Button variant="tonal" icon={copied ? 'check' : 'content-copy'} onClick={() => void copy()}>
              {copied ? 'Kopiert' : 'Link kopieren'}
            </Button>
            {canShare && (
              <Button variant="tonal" icon="open-in-new" onClick={() => void share()}>
                Teilen
              </Button>
            )}
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      open
      title="Mitglied einladen"
      onClose={() => onClose(false)}
      footer={
        <>
          <Button variant="text" onClick={() => onClose(false)} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} busy={busy} icon="link">
            Link erzeugen
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit}>
        <fieldset className="role-options" ref={rolesRef}>
          <legend>Rolle</legend>
          {roles.map((r) => (
            <label key={r} className="role-option">
              <input
                type="radio"
                name={`${formId}-role`}
                value={r}
                checked={role === r}
                onChange={() => setRole(r)}
              />
              <span>
                <strong>{roleLabel[r]}</strong>
                <small>{roleDescription[r]}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <TextField
          label="Für wen? (optional)"
          hint="Nur als Notiz in der Liste, zum Beispiel die E-Mail-Adresse. RackLog verschickt keine E-Mails."
          type="email"
          value={email}
          onChange={setEmail}
          autoComplete="off"
        />
        {error && <Notice variant="error">Die Einladung konnte nicht angelegt werden.</Notice>}
      </form>
    </Modal>
  )
}
