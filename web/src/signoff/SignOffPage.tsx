import { useEffect, useState } from 'react'
// Only the error class: the page must not call api(), which needs a session.
import { ApiError } from '../api'
import { formatDate } from '../format'
import { lookupSignOffLink, signSignOffLink } from '../signOffApi'
import type { Signature, SignOffLookup, SignOffSignInput } from '../types'
import { Button, Icon, LoadingIndicator, Notice } from '../ui'
import { SignatureView } from './SignatureView'
import { SignOffForm } from './SignOffForm'
import { SignOffItemList } from './SignOffItemList'
import './signOff.css'

type State =
  | { state: 'loading' }
  | { state: 'invalid' }
  | { state: 'unreachable' }
  | { state: 'found'; lookup: SignOffLookup }
  | { state: 'signed'; lookup: SignOffLookup; name: string; at: Date; signature: Signature }

/** "2025-01-31" becomes "31.01.2025", without a detour through UTC. */
function formatDay(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  return match ? `${match[3]}.${match[2]}.${match[1]}` : day || '–'
}

const count = (n: number): string => (n === 1 ? '1 Prüfung' : `${n} Prüfungen`)

/**
 * The page behind a sign-off link, "#/abnahme/<token>", without signing in:
 * what the sign-off covers, the signer's details and the signature.
 */
export function SignOffPage({ token }: { token: string }) {
  // A new token starts afresh, also when only the hash changes.
  return <SignOffLink key={token} token={token} />
}

function SignOffLink({ token }: { token: string }) {
  const [view, setView] = useState<State>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    lookupSignOffLink(token).then(
      (lookup) => !cancelled && setView(lookup ? { state: 'found', lookup } : { state: 'invalid' }),
      () => !cancelled && setView({ state: 'unreachable' }),
    )
    return () => {
      cancelled = true
    }
  }, [token, attempt])

  function retry() {
    setView({ state: 'loading' })
    setAttempt((n) => n + 1)
  }

  async function sign(lookup: SignOffLookup, input: SignOffSignInput) {
    setBusy(true)
    setError(null)
    try {
      await signSignOffLink(token, input)
      setView({ state: 'signed', lookup, name: input.name, at: new Date(), signature: input.signature })
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0
      if (status === 404) {
        setView({ state: 'invalid' })
      } else {
        setError(
          status === 400
            ? 'Die Angaben wurden nicht angenommen. Prüfe deinen Namen und unterschreibe neu.'
            : status === 0
              ? 'Keine Verbindung zum Server. Prüfe die Verbindung und versuche es erneut.'
              : 'Das Abzeichnen hat nicht geklappt. Bitte versuche es gleich noch einmal.',
        )
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login sign-off-page">
      <section className="login-hero login-hero-alone" aria-hidden="true">
        <span className="login-mark">
          <Icon name="racklog" size={44} />
        </span>
        <p className="login-brand">RackLog</p>
        <p className="login-tagline">PSA erfassen, prüfen und dokumentieren</p>
      </section>

      <section className="login-panel">
        {view.state === 'loading' ? (
          <LoadingIndicator label="Link wird geprüft" />
        ) : view.state === 'invalid' ? (
          <div className="login-form sign-off-sheet">
            <header className="login-header">
              <h1>Link nicht mehr gültig</h1>
            </header>
            <Notice variant="error">
              Dieser Link gilt nicht mehr. Er wurde schon benutzt, ist abgelaufen oder wurde
              zurückgezogen. Wende dich an die Person, die dir den Link geschickt hat.
            </Notice>
          </div>
        ) : view.state === 'unreachable' ? (
          <div className="login-form sign-off-sheet">
            <header className="login-header">
              <h1>Abnahme nicht erreichbar</h1>
            </header>
            <Notice variant="error">
              Die Abnahme konnte nicht geladen werden. Prüfe die Verbindung und versuche es erneut.
            </Notice>
            <Button variant="tonal" icon="refresh" onClick={retry}>
              Erneut versuchen
            </Button>
          </div>
        ) : view.state === 'signed' ? (
          <div className="login-form sign-off-sheet">
            <header className="login-header">
              <p className="sign-off-org">{view.lookup.organization_name}</p>
              <h1>Abgezeichnet</h1>
              <p className="muted">{view.lookup.title}</p>
            </header>
            <Notice variant="success">
              {view.name} hat am {formatDate(view.at.toISOString())} abgezeichnet:{' '}
              {count(view.lookup.items.length)} vom {formatDay(view.lookup.start_date)} bis{' '}
              {formatDay(view.lookup.end_date)}. Du kannst diese Seite jetzt schließen.
            </Notice>
            <SignatureView
              className="sign-off-signature"
              signature={view.signature}
              title={`Unterschrift von ${view.name}`}
            />
          </div>
        ) : (
          <SignOffContent lookup={view.lookup} busy={busy} error={error} onSign={sign} />
        )}
      </section>
    </main>
  )
}

function SignOffContent({
  lookup,
  busy,
  error,
  onSign,
}: {
  lookup: SignOffLookup
  busy: boolean
  error: string | null
  onSign: (lookup: SignOffLookup, input: SignOffSignInput) => void
}) {
  return (
    <article className="login-form sign-off-sheet">
      <header className="login-header">
        <p className="sign-off-org">{lookup.organization_name}</p>
        <h1>{lookup.title}</h1>
        <p className="muted">Abnahme von Prüfungen</p>
      </header>

      <dl className="sign-off-facts">
        <div>
          <dt>Zeitraum</dt>
          <dd>
            {formatDay(lookup.start_date)} – {formatDay(lookup.end_date)}
          </dd>
        </div>
        {lookup.type_names.length > 0 && (
          <div>
            <dt>Typen</dt>
            <dd>{lookup.type_names.join(', ')}</dd>
          </div>
        )}
        {lookup.collection_names.length > 0 && (
          <div>
            <dt>Sammlungen</dt>
            <dd>{lookup.collection_names.join(', ')}</dd>
          </div>
        )}
        <div>
          <dt>Vorbereitet von</dt>
          <dd>{lookup.created_by_name}</dd>
        </div>
        <div>
          <dt>Link gilt bis</dt>
          <dd>{formatDate(lookup.expires_at)}</dd>
        </div>
      </dl>

      <section className="sign-off-section" aria-labelledby="sign-off-items-title">
        <h2 id="sign-off-items-title">{count(lookup.items.length)}</h2>
        <p className="muted">Je Gerät die letzte Prüfung im Zeitraum.</p>
        <SignOffItemList items={lookup.items} />
      </section>

      <section className="sign-off-section" aria-labelledby="sign-off-sign-title">
        <h2 id="sign-off-sign-title">Abzeichnen</h2>
        <p className="sign-off-confirm">
          Mit deiner Unterschrift bestätigst du, dass du die oben aufgeführten Prüfungen und ihre
          Ergebnisse gesehen hast und sie abnimmst.
        </p>
        <SignOffForm nameRequired busy={busy} error={error} onSubmit={(input) => onSign(lookup, input)} />
      </section>
    </article>
  )
}
