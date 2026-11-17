import { useId, useState, type FormEvent } from 'react'
import { ApiError, createOrganization } from '../api'
import { navigate, orgPath } from '../route'
import { useAccount } from '../session'
import { Avatar, Button, ColorPicker, Modal, Notice, TextField, useSnackbar } from '../ui'
import './NewOrganizationDialog.css'

/** Creates an organization, makes the user its owner and opens it. */
export function NewOrganizationDialog({ onClose }: { onClose: () => void }) {
  const { reload } = useAccount()
  const snackbar = useSnackbar()
  const formId = useId()
  const [name, setName] = useState('')
  const [color, setColor] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const created = await createOrganization(name.trim(), color)
      await reload()
      onClose()
      navigate(orgPath(created.id, '/uebersicht'))
      snackbar.show(`„${created.name}“ ist angelegt. Du bist ihr Inhaber.`)
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 403
          ? 'Neue Organisationen darf hier nur ein Administrator dieser Installation anlegen.'
          : 'Die Organisation konnte nicht angelegt werden.',
      )
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title="Neue Organisation"
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} busy={busy} icon="add" disabled={name.trim().length < 2}>
            Anlegen
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit}>
        <TextField
          label="Name"
          hint="Zum Beispiel ein Verein, eine Halle oder eine Firma. Du wirst ihr Inhaber."
          value={name}
          onChange={setName}
          minLength={2}
          maxLength={100}
          required
          autoComplete="organization"
        />
        <div className="stack">
          <div className="new-org-color">
            <Avatar name={name.trim() || '?'} color={color} shape="square" size="lg" decorative />
            <p className="muted md-body-medium">
              Die Farbe hilft, Organisationen auseinanderzuhalten. Ändern kannst du sie später in den
              Einstellungen.
            </p>
          </div>
          <ColorPicker label="Farbe" value={color} onChange={setColor} disabled={busy} />
        </div>
        {error && <Notice variant="error">{error}</Notice>}
      </form>
    </Modal>
  )
}
