import { useEffect, useId, useState, type FormEvent } from 'react'
import {
  ApiError,
  createInvitation,
  deleteInvitation,
  listInvitations,
  listMembers,
  removeMember,
  renameOrganization,
  updateMemberRole,
} from '../api'
import { formatDate, roleDescription, roleLabel } from '../format'
import { useSession } from '../session'
import type { Invitation, Member, Role } from '../types'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  List,
  ListItem,
  Modal,
  Notice,
  SelectField,
  TextField,
} from '../ui'

const invitationLink = (token: string): string => `${location.origin}/#/einladung/${token}`

/**
 * The people of the organization. Admins manage members and invitations
 * here; everyone else sees their own role and can leave.
 */
export function Team() {
  const { me, organization, can, reload } = useSession()
  const isAdmin = can('admin')
  const isOwner = can('owner')

  const [members, setMembers] = useState<Member[] | null>(null)
  const [invitations, setInvitations] = useState<Invitation[]>([])
  const [loadFailed, setLoadFailed] = useState(false)
  const [version, setVersion] = useState(0)

  const [inviting, setInviting] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [removing, setRemoving] = useState<Member | 'self' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!isAdmin) return
    let cancelled = false
    Promise.all([listMembers(), listInvitations()])
      .then(([loadedMembers, loadedInvitations]) => {
        if (cancelled) return
        setMembers(loadedMembers)
        setInvitations(loadedInvitations)
        setLoadFailed(false)
      })
      .catch(() => !cancelled && setLoadFailed(true))
    return () => {
      cancelled = true
    }
  }, [isAdmin, version])

  const refresh = () => setVersion((v) => v + 1)

  /** Explains why the server refused a change to a member. */
  function explain(err: unknown): string {
    if (err instanceof ApiError && err.status === 409) {
      return 'Eine Organisation braucht mindestens einen Inhaber. Ernenne zuerst einen weiteren.'
    }
    if (err instanceof ApiError && err.status === 403) {
      return 'Dafür reicht deine Rolle nicht aus.'
    }
    return 'Die Änderung konnte nicht gespeichert werden.'
  }

  async function changeRole(member: Member, role: Role) {
    setBusy(true)
    setError(null)
    try {
      await updateMemberRole(member.user_id, role)
      // Changing your own role changes what you may see.
      if (member.user_id === me.user.id) await reload()
      refresh()
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy(false)
    }
  }

  async function confirmRemove() {
    if (!removing) return
    const self = removing === 'self' || removing.user_id === me.user.id
    setBusy(true)
    setError(null)
    try {
      await removeMember(removing === 'self' ? me.user.id : removing.user_id)
      setRemoving(null)
      if (self) await reload()
      else refresh()
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy(false)
    }
  }

  async function withdraw(invitation: Invitation) {
    setError(null)
    try {
      await deleteInvitation(invitation.id)
      refresh()
    } catch (err) {
      setError(explain(err))
    }
  }

  // Admins may hand out every role except owner; owners may hand out all.
  const assignable: Role[] = isOwner
    ? ['owner', 'admin', 'inspector', 'viewer']
    : ['admin', 'inspector', 'viewer']

  return (
    <>
      <Card
        title={organization.name}
        actions={
          isAdmin && (
            <Button size="sm" variant="secondary" onClick={() => setRenaming(true)}>
              Umbenennen
            </Button>
          )
        }
      >
        <p>
          Du bist hier {roleLabel[organization.role]}:{' '}
          <span className="muted">{roleDescription[organization.role]}.</span>
        </p>
        {error && removing === null && <Notice variant="error">{error}</Notice>}
        <div className="actions">
          <Button variant="secondary" onClick={() => setRemoving('self')}>
            Organisation verlassen
          </Button>
        </div>
      </Card>

      {isAdmin && (
        <Card
          title="Mitglieder"
          actions={
            <Button size="sm" onClick={() => setInviting(true)}>
              Einladen
            </Button>
          }
        >
          {loadFailed && <Notice variant="error">Die Mitglieder konnten nicht geladen werden.</Notice>}
          {members === null && !loadFailed && <p className="muted">Lädt …</p>}
          {members && (
            <List>
              {members.map((member) => {
                // Only owners may change or remove owners.
                const locked = member.role === 'owner' && !isOwner
                return (
                  <ListItem
                    key={member.user_id}
                    title={
                      <>
                        {member.name} {member.user_id === me.user.id && <Badge>Du</Badge>}
                      </>
                    }
                    detail={member.email}
                    actions={
                      locked ? (
                        <Badge>{roleLabel[member.role]}</Badge>
                      ) : (
                        <>
                          <SelectField
                            label={`Rolle von ${member.name}`}
                            hideLabel
                            options={assignable.map((role) => ({
                              value: role,
                              label: roleLabel[role],
                            }))}
                            value={member.role}
                            onChange={(role) => void changeRole(member, role)}
                            disabled={busy}
                          />
                          {member.user_id !== me.user.id && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setRemoving(member)}
                              disabled={busy}
                            >
                              Entfernen
                            </Button>
                          )}
                        </>
                      )
                    }
                  />
                )
              })}
            </List>
          )}
        </Card>
      )}

      {isAdmin && invitations.length > 0 && (
        <Card title="Offene Einladungen">
          <p className="muted">
            Der Link einer Einladung wird nur beim Anlegen angezeigt. Ist er verloren, ziehe die
            Einladung zurück und lege eine neue an.
          </p>
          <List>
            {invitations.map((invitation) => (
              <ListItem
                key={invitation.id}
                title={
                  <>
                    {invitation.email || 'Ohne Namen'} <Badge>{roleLabel[invitation.role]}</Badge>
                  </>
                }
                detail={`gültig bis ${formatDate(invitation.expires_at)}`}
                actions={
                  <Button variant="ghost" size="sm" onClick={() => void withdraw(invitation)}>
                    Zurückziehen
                  </Button>
                }
              />
            ))}
          </List>
        </Card>
      )}

      {inviting && (
        <InviteDialog
          roles={assignable.filter((role) => role !== 'owner')}
          onClose={() => {
            setInviting(false)
            refresh()
          }}
        />
      )}

      {renaming && (
        <RenameDialog
          name={organization.name}
          onClose={() => setRenaming(false)}
          onSaved={async () => {
            setRenaming(false)
            await reload()
          }}
        />
      )}

      <ConfirmDialog
        open={removing !== null}
        title={removing === 'self' ? 'Organisation verlassen' : 'Mitglied entfernen'}
        confirmLabel={removing === 'self' ? 'Verlassen' : 'Entfernen'}
        danger
        busy={busy}
        error={error}
        onConfirm={confirmRemove}
        onCancel={() => {
          setRemoving(null)
          setError(null)
        }}
      >
        {removing === 'self'
          ? `Du verlierst den Zugriff auf „${organization.name}“. Zurück kommst du nur mit einer neuen Einladung.`
          : `${removing?.name ?? ''} verliert den Zugriff auf „${organization.name}“. Erfasste Prüfungen bleiben erhalten.`}
      </ConfirmDialog>
    </>
  )
}

interface InviteDialogProps {
  roles: Role[]
  onClose: () => void
}

function InviteDialog({ roles, onClose }: InviteDialogProps) {
  const formId = useId()
  const [role, setRole] = useState<Role>('inspector')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [created, setCreated] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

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

  if (created) {
    return (
      <Modal
        open
        title="Einladungslink"
        onClose={onClose}
        footer={
          <>
            <Button variant="secondary" onClick={copy}>
              {copied ? 'Kopiert' : 'Link kopieren'}
            </Button>
            <Button onClick={onClose}>Fertig</Button>
          </>
        }
      >
        <p>
          Schicke diesen Link der Person, die du einladen willst. Er gilt 14 Tage und einmal, und
          er wird nur jetzt angezeigt.
        </p>
        <TextField
          label="Link"
          value={created}
          onChange={() => undefined}
          readOnly
          onFocus={(e) => e.target.select()}
        />
      </Modal>
    )
  }

  return (
    <Modal
      open
      title="Mitglied einladen"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} busy={busy}>
            Link erzeugen
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit}>
        <SelectField
          label="Rolle"
          options={roles.map((r) => ({ value: r, label: `${roleLabel[r]}: ${roleDescription[r]}` }))}
          value={role}
          onChange={setRole}
        />
        <TextField
          label="E-Mail-Adresse (optional)"
          hint="Nur als Notiz, für wen die Einladung gedacht ist. RackLog verschickt keine E-Mails."
          type="email"
          value={email}
          onChange={setEmail}
        />
        {error && <Notice variant="error">Die Einladung konnte nicht angelegt werden.</Notice>}
      </form>
    </Modal>
  )
}

interface RenameDialogProps {
  name: string
  onClose: () => void
  onSaved: () => Promise<void>
}

function RenameDialog({ name: current, onClose, onSaved }: RenameDialogProps) {
  const formId = useId()
  const [name, setName] = useState(current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(false)
    try {
      await renameOrganization(name.trim())
      await onSaved()
    } catch {
      setError(true)
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title="Organisation umbenennen"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} busy={busy}>
            Speichern
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit}>
        <TextField
          label="Name"
          value={name}
          onChange={setName}
          minLength={2}
          maxLength={100}
          required
        />
        {error && <Notice variant="error">Der Name konnte nicht gespeichert werden.</Notice>}
      </form>
    </Modal>
  )
}
