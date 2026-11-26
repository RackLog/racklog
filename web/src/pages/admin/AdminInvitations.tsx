import { useId, useState, type FormEvent } from 'react'
import {
  createPlatformInvitation,
  explainAdminError,
  listPlatformInvitations,
  platformInvitationUrl,
  revokePlatformInvitation,
} from '../../adminApi'
import { formatDate } from '../../format'
import { InviteShare } from '../../shell/InviteShare'
import type { PlatformInvitation, PlatformInvitationStatus } from '../../types'
import {
  Badge,
  Button,
  ConfirmDialog,
  Icon,
  IconButton,
  List,
  ListItem,
  Modal,
  Notice,
  Skeleton,
  Switch,
  TextField,
  useSnackbar,
  type BadgeVariant,
} from '../../ui'
import { LoadError } from '../org/LoadError'
import { useLoad } from '../org/useLoad'

const STATUS: Record<PlatformInvitationStatus, { label: string; variant: BadgeVariant }> = {
  open: { label: 'Offen', variant: 'primary' },
  redeemed: { label: 'Eingelöst', variant: 'success' },
  revoked: { label: 'Zurückgezogen', variant: 'neutral' },
  expired: { label: 'Abgelaufen', variant: 'warning' },
}

/** Invitations to register on this instance, without an organization. */
export function AdminInvitations() {
  const snackbar = useSnackbar()
  const { data, failed, retry } = useLoad(listPlatformInvitations)
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState<PlatformInvitation | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function revoke() {
    if (!revoking) return
    setBusy(true)
    setError(null)
    try {
      await revokePlatformInvitation(revoking.id)
      snackbar.show('Einladung zurückgezogen.')
      setRevoking(null)
      retry()
    } catch (err) {
      setError(explainAdminError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="admin-toolbar">
        <p className="admin-muted">Mit einer Plattform-Einladung kann sich jemand registrieren, auch wenn die Registrierung geschlossen ist.</p>
        <Button icon="person-add" size="sm" onClick={() => setCreating(true)}>
          Einladen
        </Button>
      </div>
      {failed && <LoadError onRetry={retry}>Die Einladungen konnten nicht geladen werden.</LoadError>}
      {data === undefined ? (
        !failed && <Skeleton lines={4} />
      ) : data.length === 0 ? (
        <p className="admin-none">Noch keine Plattform-Einladungen.</p>
      ) : (
        <List>
          {data.map((inv) => (
            <ListItem
              key={inv.id}
              leading={
                <span className="list-icon">
                  <Icon name="mail" size={20} />
                </span>
              }
              title={
                <>
                  {inv.email || inv.note || 'Ohne Notiz'}
                  <span className="admin-badges">
                    <Badge variant={STATUS[inv.status].variant}>{STATUS[inv.status].label}</Badge>
                    {inv.can_create_organizations && <Badge icon="apartment">Darf Organisationen anlegen</Badge>}
                  </span>
                </>
              }
              detail={detail(inv)}
              actions={
                inv.status === 'open' ? (
                  <IconButton icon="close" label="Einladung zurückziehen" onClick={() => setRevoking(inv)} />
                ) : undefined
              }
            />
          ))}
        </List>
      )}

      {creating && (
        <CreateDialog
          onClose={(created) => {
            setCreating(false)
            if (created) retry()
          }}
        />
      )}
      <ConfirmDialog
        open={revoking !== null}
        title="Einladung zurückziehen?"
        confirmLabel="Zurückziehen"
        danger
        busy={busy}
        error={error}
        onConfirm={() => void revoke()}
        onCancel={() => {
          setRevoking(null)
          setError(null)
        }}
      >
        Der Link funktioniert danach nicht mehr.
      </ConfirmDialog>
    </>
  )
}

function detail(inv: PlatformInvitation): string {
  const parts = [`von ${inv.created_by_name || 'unbekannt'} am ${formatDate(inv.created_at)}`]
  if (inv.status === 'open') parts.push(`gültig bis ${formatDate(inv.expires_at)}`)
  if (inv.status === 'redeemed') parts.push(`eingelöst von ${inv.redeemed_by_name} am ${formatDate(inv.redeemed_at)}`)
  if (inv.status === 'revoked') parts.push(`zurückgezogen am ${formatDate(inv.revoked_at)}`)
  if (inv.email && inv.note) parts.push(inv.note)
  return parts.join(' · ')
}

function CreateDialog({ onClose }: { onClose: (created: boolean) => void }) {
  const formId = useId()
  const [email, setEmail] = useState('')
  const [note, setNote] = useState('')
  const [days, setDays] = useState('7')
  const [canCreate, setCanCreate] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<PlatformInvitation | null>(null)

  const dayValue = Number(days)
  const daysInvalid = !Number.isInteger(dayValue) || dayValue < 1 || dayValue > 90

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (daysInvalid) return
    setBusy(true)
    setError(null)
    try {
      setCreated(
        await createPlatformInvitation({
          can_create_organizations: canCreate,
          expires_in_days: dayValue,
          email: email.trim(),
          note: note.trim(),
        }),
      )
    } catch (err) {
      setError(explainAdminError(err, 'Die Einladung konnte nicht angelegt werden.'))
    } finally {
      setBusy(false)
    }
  }

  if (created) {
    const purpose = created.can_create_organizations
      ? 'Du kannst dort anschließend auch eine eigene Organisation anlegen.'
      : 'Danach kann dich eine Organisation in ihr Team einladen.'
    return (
      <Modal
        open
        title="Einladungslink"
        onClose={() => onClose(true)}
        footer={<Button onClick={() => onClose(true)}>Fertig</Button>}
      >
        <p>Gültig bis {formatDate(created.expires_at)}, einmal verwendbar. Du siehst den Link nur jetzt.</p>
        <InviteShare
          url={platformInvitationUrl(created.token ?? '')}
          title="Einladung zu RackLog"
          text={`Hallo,\n\ndu bist eingeladen, dir ein Konto bei RackLog anzulegen, um Sicherheitsausrüstung und ihre Prüfungen zu verwalten. ${purpose} Registriere dich über diesen Link:`}
        />
      </Modal>
    )
  }

  return (
    <Modal
      open
      title="Plattform-Einladung"
      onClose={() => onClose(false)}
      footer={
        <>
          <Button variant="text" onClick={() => onClose(false)} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} busy={busy} icon="link" disabled={daysInvalid}>
            Link erzeugen
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit}>
        <TextField label="E-Mail (optional)" type="email" value={email} onChange={setEmail} autoComplete="off" />
        <TextField label="Notiz (optional)" value={note} onChange={setNote} autoComplete="off" />
        <TextField
          label="Gültig für Tage"
          inputMode="numeric"
          value={days}
          onChange={setDays}
          error={daysInvalid ? 'Zwischen 1 und 90 Tagen.' : undefined}
        />
        <Switch label="Darf Organisationen anlegen" checked={canCreate} onChange={setCanCreate} />
        {error && <Notice variant="error">{error}</Notice>}
      </form>
    </Modal>
  )
}
