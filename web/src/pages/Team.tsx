import { useEffect, useId, useState, type FormEvent } from 'react'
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
  ButtonGroup,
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
import { formatRemaining } from './org/text'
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
  const { can, path } = useSession()
  const isAdmin = can('admin')
  const query = useRouteQuery()
  const [inviting, setInviting] = useState(() => isAdmin && new URLSearchParams(query).has('einladen'))
  const [showRoles, setShowRoles] = useState(false)

  // Drop "?einladen=1" so the dialog does not open again on the way back.
  useEffect(() => {
    if (new URLSearchParams(query).has('einladen')) navigate(path('/team'), { replace: true })
  }, [query, path])

  return (
    <>
      <PageHeader
        title="Team"
        actions={
          <>
            <IconButton icon="info" label="Was die Rollen dürfen" onClick={() => setShowRoles(true)} />
            {isAdmin && (
              <Button icon="person-add" size="sm" onClick={() => setInviting(true)}>
                Einladen
              </Button>
            )}
          </>
        }
      />
      {isAdmin ? (
        <AdminTeam inviting={inviting} onInvitingChange={setInviting} />
      ) : (
        <YourRole />
      )}
      <LeaveRow />
      <RolesDialog open={showRoles} onClose={() => setShowRoles(false)} />
    </>
  )
}

/** For members who cannot manage the team: who they are here. */
function YourRole() {
  const { me, organization } = useSession()
  return (
    <div className="team-self">
      <Avatar name={me.user.name} size="sm" decorative />
      <span className="team-self-text">
        <strong>{me.user.name}</strong>
        <span>{me.user.email}</span>
      </span>
      <Badge variant="primary">{roleLabel[organization.role]}</Badge>
    </div>
  )
}

/** What each role may do; reference material behind the info button. */
function RolesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { organization } = useSession()
  return (
    <Modal open={open} title="Rollen" onClose={onClose}>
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
    </Modal>
  )
}

/** Leaving, for everyone. The last owner is refused by the server. */
function LeaveRow() {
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
    <section className="danger-row" aria-label="Organisation verlassen">
      <Icon name="logout" size={20} className="danger-row-icon" />
      <span className="danger-row-text">Organisation verlassen</span>
      <Button variant="outlined" size="sm" onClick={() => setConfirming(true)}>
        Verlassen
      </Button>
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
        Du verlierst den Zugriff auf „{organization.name}“. Deine erfassten Prüfungen bleiben
        erhalten. Zurück kommst du nur mit einer neuen Einladung.
      </ConfirmDialog>
    </section>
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

      <section className="team-section" aria-labelledby="team-members">
        <h2 id="team-members" className="team-head">
          Mitglieder{members && ` · ${members.length}`}
        </h2>
        {sorted === undefined ? (
          !failed && <MemberSkeleton />
        ) : (
          <div className="team-list">
            <List>
            {sorted.map((member) => {
              const self = member.user_id === me.user.id
              // Only owners may change or remove owners.
              const locked = member.role === 'owner' && !isOwner
              return (
                <ListItem
                  key={member.user_id}
                  leading={<Avatar name={member.name} size="sm" decorative />}
                  title={member.name}
                  detail={
                    <span title={`seit ${formatDate(member.joined_at)}`}>
                      {self && <strong className="team-you">Du · </strong>}
                      {member.email}
                    </span>
                  }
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
                      {!self && !locked ? (
                        <IconButton
                          icon="person-remove"
                          label={`${member.name} entfernen`}
                          onClick={() => setRemoving(member)}
                          disabled={busy}
                        />
                      ) : (
                        <span className="team-action-slot" aria-hidden="true" />
                      )}
                    </span>
                  }
                />
              )
            })}
            </List>
          </div>
        )}
      </section>

      <section className="team-section" aria-labelledby="team-invitations">
        <h2 id="team-invitations" className="team-head">
          Offene Einladungen{data && data.invitations.length > 0 && ` · ${data.invitations.length}`}
        </h2>
        {data === undefined ? (
          !failed && <Skeleton lines={2} />
        ) : data.invitations.length === 0 ? (
          <p className="team-none">Keine</p>
        ) : (
          <List>
            {data.invitations.map((invitation) => (
              <ListItem
                key={invitation.id}
                leading={
                  <span className="list-icon">
                    <Icon name="mail" size={20} />
                  </span>
                }
                title={invitation.email || 'Ohne Notiz'}
                detail={`${roleLabel[invitation.role]} · ${formatRemaining(invitation.expires_at)}, bis ${formatDate(invitation.expires_at)}`}
                actions={
                  <IconButton
                    icon="close"
                    label={`Einladung ${invitation.email || 'ohne Notiz'} zurückziehen`}
                    onClick={() => void withdraw(invitation)}
                  />
                }
              />
            ))}
          </List>
        )}
      </section>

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
        <p>
          Als <strong>{roleLabel[role]}</strong>, 14 Tage und einmal gültig. Du siehst ihn nur jetzt.
        </p>
        <div className="invite-link">
          <code>{created}</code>
          <div className="actions">
            <Button variant="tonal" size="sm" icon={copied ? 'check' : 'content-copy'} onClick={() => void copy()}>
              {copied ? 'Kopiert' : 'Link kopieren'}
            </Button>
            {canShare && (
              <Button variant="tonal" size="sm" icon="open-in-new" onClick={() => void share()}>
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
        <ButtonGroup
          label="Rolle"
          fullWidth
          options={roles.map((r) => ({ value: r, label: roleLabel[r] }))}
          value={role}
          onChange={setRole}
        />
        <TextField
          label="Notiz, z. B. E-Mail (optional)"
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
