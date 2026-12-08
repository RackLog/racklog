import { useState, type FormEvent } from 'react'
import type { Signature, SignOffSignInput } from '../types'
import { Button, Notice, TextField } from '../ui'
import { SignaturePad } from './SignaturePad'
import './signOff.css'

export interface SignOffFormProps {
  /** Prefills the name, e.g. with the member's own. */
  defaultName?: string
  /** Through the link the name is required; a member may leave it empty. */
  nameRequired: boolean
  busy?: boolean
  /** Shown above the button, e.g. why the server refused. */
  error?: string | null
  /** Default "Abzeichnen". */
  submitLabel?: string
  onSubmit: (input: SignOffSignInput) => void
}

/** The longest text the server takes for each detail. */
const TEXT_MAX = 100

const clean = (text: string): string => text.trim().slice(0, TEXT_MAX)

/**
 * The signer's details (name, qualification, company, place) and the
 * signature field. Submits only with a signature, and with a name where
 * it is required.
 */
export function SignOffForm({
  defaultName = '',
  nameRequired,
  busy = false,
  error,
  submitLabel = 'Abzeichnen',
  onSubmit,
}: SignOffFormProps) {
  const [name, setName] = useState(defaultName)
  const [qualification, setQualification] = useState('')
  const [company, setCompany] = useState('')
  const [place, setPlace] = useState('')
  const [signature, setSignature] = useState<Signature | null>(null)

  const nameMissing = nameRequired && name.trim() === ''
  const ready = signature !== null && !nameMissing

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready || busy) return
    onSubmit({
      name: clean(name),
      qualification: clean(qualification),
      company: clean(company),
      place: clean(place),
      signature,
    })
  }

  return (
    <form className="sign-off-form" onSubmit={submit} noValidate>
      <TextField
        label="Name"
        name="name"
        autoComplete="name"
        value={name}
        onChange={setName}
        maxLength={TEXT_MAX}
        required={nameRequired}
        hint={nameRequired ? undefined : 'Leer lassen für den Namen deines Kontos'}
        disabled={busy}
      />
      <TextField
        label="Qualifikation"
        name="qualification"
        value={qualification}
        onChange={setQualification}
        maxLength={TEXT_MAX}
        hint="z. B. Sachkundige/r für PSA gegen Absturz"
        disabled={busy}
      />
      <TextField
        label="Firma"
        name="company"
        autoComplete="organization"
        value={company}
        onChange={setCompany}
        maxLength={TEXT_MAX}
        disabled={busy}
      />
      <TextField
        label="Ort"
        name="place"
        autoComplete="address-level2"
        value={place}
        onChange={setPlace}
        maxLength={TEXT_MAX}
        hint="Wo du abzeichnest"
        disabled={busy}
      />
      <SignaturePad value={signature} onChange={setSignature} disabled={busy} />
      {error && <Notice variant="error">{error}</Notice>}
      {/* Always there, so the field does not move under the finger once signed. */}
      <p className="sign-off-form-missing" aria-live="polite">
        {ready
          ? 'Alles da. Du kannst jetzt abzeichnen.'
          : nameMissing && !signature
            ? 'Zum Abzeichnen fehlen noch dein Name und deine Unterschrift.'
            : nameMissing
              ? 'Zum Abzeichnen fehlt noch dein Name.'
              : 'Zum Abzeichnen fehlt noch deine Unterschrift.'}
      </p>
      <Button type="submit" icon="verified" busy={busy} disabled={!ready}>
        {submitLabel}
      </Button>
    </form>
  )
}
