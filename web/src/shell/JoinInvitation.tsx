import { useEffect, useState } from 'react'
import { acceptInvitation, ApiError, lookupInvitation } from '../api'
import { roleDescription, roleLabel } from '../format'
import { navigate, orgPath } from '../route'
import { useAccount } from '../session'
import type { InvitationInfo } from '../types'
import { Avatar, Badge, Button, Card, EmptyState, LoadingIndicator, Notice, useSnackbar } from '../ui'

type Lookup =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'invalid' }
  | { state: 'found'; info: InvitationInfo }

/** Lets a signed-in user accept the invitation link they arrived with. */
export function JoinInvitation({ token }: { token: string }) {
  const { me, reload } = useAccount()
  const snackbar = useSnackbar()
  const [lookup, setLookup] = useState<Lookup>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    lookupInvitation(token)
      .then((info) => {
        if (!cancelled) setLookup(info ? { state: 'found', info } : { state: 'invalid' })
      })
      .catch(() => !cancelled && setLookup({ state: 'failed' }))
    return () => {
      cancelled = true
    }
  }, [token, attempt])

  async function join(info: InvitationInfo) {
    setBusy(true)
    setError(null)
    try {
      const joined = await acceptInvitation(token)
      await reload()
      navigate(orgPath(joined.id, '/uebersicht'), { replace: true })
      snackbar.show(`Willkommen in „${info.organization_name}“!`)
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 409
          ? 'Du bist schon Mitglied dieser Organisation, oder die Einladung wurde gerade schon benutzt.'
          : 'Die Einladung konnte nicht angenommen werden. Vielleicht ist sie inzwischen abgelaufen.',
      )
      setBusy(false)
    }
  }

  if (lookup.state === 'loading') {
    return (
      <div className="page-loading">
        <LoadingIndicator label="Einladung wird geprüft" />
      </div>
    )
  }

  if (lookup.state === 'failed') {
    return (
      <EmptyState
        icon="error"
        title="Einladung konnte nicht geprüft werden"
        action={
          <Button
            icon="refresh"
            onClick={() => {
              setLookup({ state: 'loading' })
              setAttempt((n) => n + 1)
            }}
          >
            Erneut versuchen
          </Button>
        }
      >
        <p>Vielleicht ist der Server gerade nicht erreichbar.</p>
      </EmptyState>
    )
  }

  if (lookup.state === 'invalid') {
    return (
      <EmptyState
        icon="link-off"
        title="Einladung nicht mehr gültig"
        action={
          <Button variant="tonal" onClick={() => navigate('/', { replace: true })}>
            Weiter zu RackLog
          </Button>
        }
      >
        <p>
          Der Link ist abgelaufen, wurde schon benutzt oder zurückgezogen. Bitte die Person, die dich
          eingeladen hat, um einen neuen.
        </p>
      </EmptyState>
    )
  }

  const { info } = lookup
  const meantForSomeoneElse =
    info.email !== '' && info.email.toLowerCase() !== me.user.email.toLowerCase()

  return (
    <div className="narrow-page">
      <Card className="invitation-card">
        <div className="invitation-head">
          <Avatar name={info.organization_name} shape="square" size="xl" decorative />
          <div>
            <p className="invitation-kicker">Einladung</p>
            <h1 className="invitation-title">{info.organization_name}</h1>
          </div>
        </div>
        <p>
          Du bist eingeladen, „{info.organization_name}“ beizutreten, als{' '}
          <Badge variant="primary">{roleLabel[info.role]}</Badge>
        </p>
        <p className="muted">
          {roleLabel[info.role]}: {roleDescription[info.role]}.
        </p>
        <p className="muted md-body-medium">
          Du trittst als <strong>{me.user.name}</strong> ({me.user.email}) bei.
        </p>
        {meantForSomeoneElse && (
          <Notice variant="warning">
            Die Einladung ist für {info.email} gedacht. Wenn das nicht du bist, melde dich besser
            mit dem richtigen Konto an.
          </Notice>
        )}
        {error && <Notice variant="error">{error}</Notice>}
        <div className="actions">
          <Button onClick={() => void join(info)} busy={busy} icon="group-add" size="lg">
            Beitreten
          </Button>
          <Button
            variant="text"
            size="lg"
            onClick={() => navigate('/', { replace: true })}
            disabled={busy}
          >
            Nicht jetzt
          </Button>
        </div>
      </Card>
    </div>
  )
}
