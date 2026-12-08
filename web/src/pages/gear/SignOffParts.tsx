import { useState } from 'react'
import { ApiError } from '../../api'
import { useSession } from '../../session'
import { signAsMember, signOffPdf } from '../../signOffApi'
import { SignOffForm } from '../../signoff/SignOffForm'
import type { SignOff } from '../../types'
import { Button, useSnackbar } from '../../ui'
import { checkCount, signOffPeriod } from './signOffText'
import './signOffs.css'

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

/** A button that downloads the PDF of a signed sign-off. */
export function SignOffPdfButton({
  signOff,
  label = 'PDF herunterladen',
  variant = 'tonal',
}: {
  signOff: Pick<SignOff, 'id' | 'title'>
  label?: string
  variant?: 'tonal' | 'text' | 'filled'
}) {
  const snackbar = useSnackbar()
  const [busy, setBusy] = useState(false)

  async function run() {
    setBusy(true)
    try {
      const blob = await signOffPdf(signOff.id)
      download(blob, `Abnahme-${(signOff.title || 'PSA-Prüfbericht').replaceAll(/\s+/g, '-')}.pdf`)
      snackbar.show('Abnahme als PDF heruntergeladen.')
    } catch (err) {
      snackbar.show(err instanceof ApiError && err.status === 409 ? 'Noch nicht abgenommen.' : 'PDF nicht erstellt.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Button variant={variant} icon="download" busy={busy} onClick={() => void run()}>
      {label}
    </Button>
  )
}

/**
 * Signing with the member's own account. Calls onSigned with the answer;
 * onConflict when someone signed first (e.g. through the link).
 */
export function SignOffSelfSign({
  signOff,
  onSigned,
  onConflict,
}: {
  signOff: SignOff
  onSigned: (signed: SignOff) => void
  onConflict: () => void
}) {
  const { me } = useSession()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  return (
    <div className="stack gear-tight">
      <p className="signoff-hint">
        Du zeichnest {checkCount(signOff.item_count)} von {signOffPeriod(signOff)} mit deinem Konto ab. Ohne Namen
        steht dein Kontoname auf der Abnahme.
      </p>
      <SignOffForm
        defaultName={me.user.name}
        nameRequired={false}
        busy={busy}
        error={error}
        submitLabel="Abzeichnen"
        onSubmit={(input) => {
          setBusy(true)
          setError(null)
          signAsMember(signOff.id, input).then(
            (signed) => {
              setBusy(false)
              onSigned(signed)
            },
            (err: unknown) => {
              setBusy(false)
              if (err instanceof ApiError && err.status === 409) {
                setError('Diese Abnahme ist schon abgezeichnet oder zurückgezogen.')
                onConflict()
              } else if (err instanceof ApiError && err.status === 400) {
                setError('Angaben nicht angenommen. Prüfe Unterschrift und Felder.')
              } else {
                setError('Nicht abgezeichnet. Versuch es noch einmal.')
              }
            },
          )
        }}
      />
    </div>
  )
}
