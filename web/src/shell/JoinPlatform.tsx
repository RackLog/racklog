import { useEffect, useRef, useState } from 'react'
import { acceptPlatformInvitation, ApiError } from '../api'
import { navigate } from '../route'
import { useAccount } from '../session'
import { Button, EmptyState, LoadingIndicator } from '../ui'

type Result =
  | { state: 'busy' }
  | { state: 'done'; canCreate: boolean }
  | { state: 'failed'; message: string }

/**
 * A signed-in user opened a platform invitation link
 * (#/plattform-einladung/:token): the link is redeemed for their account
 * right away, which may grant the right to create organizations.
 */
export function JoinPlatform({ token }: { token: string }) {
  const { reload } = useAccount()
  const [result, setResult] = useState<Result>({ state: 'busy' })
  // A link can be redeemed once; StrictMode must not send it twice.
  const sent = useRef<string | null>(null)

  useEffect(() => {
    if (sent.current === token) return
    sent.current = token
    acceptPlatformInvitation(token)
      .then(async (accepted) => {
        await reload()
        setResult({ state: 'done', canCreate: accepted.can_create_organizations })
      })
      .catch((err: unknown) => {
        const status = err instanceof ApiError ? err.status : 0
        setResult({
          state: 'failed',
          message:
            status === 404 || status === 410
              ? 'Dieser Link ist unbekannt, abgelaufen oder zurückgezogen. Bitte um einen neuen.'
              : status === 409
                ? 'Dieser Link wurde schon benutzt.'
                : 'Der Link konnte nicht eingelöst werden. Bitte später erneut versuchen.',
        })
      })
  }, [token, reload])

  const leave = () => navigate('/organisationen', { replace: true })

  if (result.state === 'busy') {
    return (
      <div className="page-loading">
        <LoadingIndicator label="Link wird eingelöst" />
      </div>
    )
  }

  if (result.state === 'failed') {
    return (
      <EmptyState
        icon="link-off"
        title="Link nicht eingelöst"
        action={
          <Button variant="tonal" onClick={leave}>
            Weiter zu RackLog
          </Button>
        }
      >
        <p>{result.message}</p>
      </EmptyState>
    )
  }

  return (
    <EmptyState
      icon="check-circle"
      title="Link eingelöst"
      action={
        <Button onClick={leave} trailingIcon="arrow-forward">
          {result.canCreate ? 'Organisation anlegen' : 'Weiter'}
        </Button>
      }
    >
      <p>
        {result.canCreate
          ? 'Du kannst jetzt eigene Organisationen anlegen.'
          : 'Dein Konto ist freigeschaltet. Einer Organisation trittst du mit ihrem Einladungslink bei.'}
      </p>
    </EmptyState>
  )
}
