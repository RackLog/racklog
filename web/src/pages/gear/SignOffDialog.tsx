import { useState } from 'react'
import { ApiError } from '../../api'
import { formatDate } from '../../format'
import { createSignOff, signOffLinkUrl, withdrawSignOff } from '../../signOffApi'
import type { SignOff, SignOffInput } from '../../types'
import { Button, Icon, Modal, Notice } from '../../ui'
import { SignOffPdfButton, SignOffSelfSign } from './SignOffParts'
import { signedLine } from './signOffText'
import { SignOffQr } from './SignOffQr'
import './signOffs.css'

export interface SignOffDialogProps {
  /** What the server gets: the current choice of the report. */
  input: SignOffInput
  /** The same choice in words, for the summary. */
  rangeLabel: string
  typesLabel: string
  collectionLabel: string
  onClose: () => void
  /** A sign-off was prepared, signed or withdrawn; the list should reload. */
  onChanged: () => void
}

type Stage =
  | { kind: 'choose' }
  | { kind: 'link'; signOff: SignOff }
  | { kind: 'sign'; signOff: SignOff }
  | { kind: 'signed'; signOff: SignOff }

/**
 * Prepares a sign-off of the report's current choice: either a link with a
 * QR code for an external inspector, or signed right away by the member.
 * Mount it to open it.
 */
export function SignOffDialog({ input, rangeLabel, typesLabel, collectionLabel, onClose, onChanged }: SignOffDialogProps) {
  const [stage, setStage] = useState<Stage>({ kind: 'choose' })
  const [busy, setBusy] = useState<'link' | 'sign' | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function prepare(next: 'link' | 'sign') {
    setBusy(next)
    setError(null)
    try {
      const signOff = await createSignOff(input)
      onChanged()
      setStage({ kind: next, signOff })
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 422
          ? 'Nichts im Zeitraum für diese Auswahl.'
          : 'Abnahme nicht vorbereitet. Versuch es noch einmal.',
      )
    } finally {
      setBusy(null)
    }
  }

  function close() {
    // Prepared only to sign here and not signed: leave nothing behind.
    if (stage.kind === 'sign') void withdrawSignOff(stage.signOff.id).then(onChanged, () => undefined)
    onClose()
  }

  const title =
    stage.kind === 'link'
      ? 'Link für die Abnahme'
      : stage.kind === 'sign'
        ? 'Selbst abzeichnen'
        : stage.kind === 'signed'
          ? 'Abgenommen'
          : 'Abnahme vorbereiten'

  return (
    <Modal
      open
      title={title}
      onClose={close}
      footer={
        stage.kind === 'choose' || stage.kind === 'sign' ? (
          <Button variant="text" onClick={close}>
            Abbrechen
          </Button>
        ) : (
          <Button onClick={close}>Fertig</Button>
        )
      }
    >
      {stage.kind === 'choose' && (
        <div className="stack gear-tight">
          <dl className="signoff-summary">
            <div>
              <dt>Titel</dt>
              <dd>{input.title || 'PSA-Prüfbericht'}</dd>
            </div>
            <div>
              <dt>Zeitraum</dt>
              <dd>{rangeLabel}</dd>
            </div>
            <div>
              <dt>Typen</dt>
              <dd>{typesLabel}</dd>
            </div>
            <div>
              <dt>Sammlung</dt>
              <dd>{collectionLabel}</dd>
            </div>
          </dl>
          <p className="signoff-hint">
            Die Abnahme umfasst die letzte Prüfung jedes Teils im Zeitraum. Sie wird jetzt festgehalten; spätere
            Prüfungen ändern sie nicht.
          </p>
          {error && <Notice variant="error">{error}</Notice>}
          <div className="signoff-choices">
            <Button icon="link" busy={busy === 'link'} disabled={busy !== null} onClick={() => void prepare('link')}>
              Link für externen Prüfer
            </Button>
            <Button
              variant="tonal"
              icon="edit-note"
              busy={busy === 'sign'}
              disabled={busy !== null}
              onClick={() => void prepare('sign')}
            >
              Selbst abzeichnen
            </Button>
          </div>
        </div>
      )}

      {stage.kind === 'link' && <SignOffLink signOff={stage.signOff} />}

      {stage.kind === 'sign' && (
        <SignOffSelfSign
          signOff={stage.signOff}
          onSigned={(signed) => {
            setStage({ kind: 'signed', signOff: signed })
            onChanged()
          }}
          onConflict={onChanged}
        />
      )}

      {stage.kind === 'signed' && (
        <div className="stack gear-tight">
          <p className="signoff-done" role="status">
            <Icon name="verified" size={24} filled className="gear-ink-success" />
            <span>{signedLine(stage.signOff)}</span>
          </p>
          <SignOffPdfButton signOff={stage.signOff} variant="filled" />
        </div>
      )}
    </Modal>
  )
}

/** The link of a fresh sign-off, as QR code and text to share or copy. */
function SignOffLink({ signOff }: { signOff: SignOff }) {
  const url = signOff.token ? signOffLinkUrl(signOff.token) : ''
  const [done, setDone] = useState(false)
  const [failed, setFailed] = useState(false)
  const canShare = typeof navigator.share === 'function'

  async function copy() {
    setFailed(false)
    try {
      await navigator.clipboard.writeText(url)
      setDone(true)
    } catch {
      setFailed(true)
    }
  }

  async function share() {
    try {
      await navigator.share({ title: `Abnahme: ${signOff.title}`, url })
    } catch (err) {
      // AbortError: the sheet was closed. Anything else: copy instead.
      if (!(err instanceof DOMException && err.name === 'AbortError')) await copy()
    }
  }

  if (!url) return <Notice variant="error">Der Link fehlt in der Antwort. Zieh die Abnahme zurück und bereite sie neu vor.</Notice>
  return (
    <div className="stack gear-tight signoff-link">
      <SignOffQr url={url} />
      <code className="signoff-url">{url}</code>
      <div className="signoff-choices">
        {canShare && (
          <Button icon="open-in-new" onClick={() => void share()}>
            Teilen
          </Button>
        )}
        <Button variant={canShare ? 'tonal' : 'filled'} icon={done ? 'check' : 'content-copy'} onClick={() => void copy()}>
          {done ? 'Link kopiert' : 'Link kopieren'}
        </Button>
      </div>
      {failed && <Notice variant="warning">Kopieren war nicht möglich. Markiere den Link und kopiere ihn selbst.</Notice>}
      <Notice variant="info">
        Der Link gilt einmal und läuft am {formatDate(signOff.expires_at)} ab. Wer ihn öffnet, sieht die Prüfungen und
        zeichnet ohne Konto ab.
      </Notice>
    </div>
  )
}
