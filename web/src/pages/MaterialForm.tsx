import { useId, useState, type FormEvent } from 'react'
import { ApiError, createMaterial, updateMaterial } from '../api'
import { today } from '../format'
import { link } from '../route'
import { TagField } from '../scan/TagField'
import { useSession } from '../session'
import type { MaterialDetail, MaterialSummary, MaterialType } from '../types'
import { Button, EmptyState, Modal, Notice, SelectField, TextField } from '../ui'
import { intervalLabel } from './gear/status'

export interface MaterialFormProps {
  types: MaterialType[]
  /** The material to edit, or null to create a new one. */
  material: MaterialSummary | null
  /** Tag ID to start a new material with, e.g. one that was just scanned. */
  initialTag?: string
  onClose: () => void
  onSaved: (material: MaterialDetail) => void
}

/** Dialog (a bottom sheet on phones) to create a piece of gear or edit its master data. */
export function MaterialForm({ types, material, initialTag, onClose, onSaved }: MaterialFormProps) {
  const { path, can } = useSession()
  const formId = useId()
  const [tag, setTag] = useState(material?.tag_id ?? initialTag ?? '')
  const [name, setName] = useState(material?.alt_name ?? '')
  const [typeId, setTypeId] = useState<number | null>(
    material?.material_type_id ?? (types.length === 1 ? types[0].id : null),
  )
  const [production, setProduction] = useState(material?.production_date ?? '')
  const [info, setInfo] = useState(material?.info ?? '')
  const [firstCheck, setFirstCheck] = useState(today())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const tagId = tag.trim()
  const tagChanged = material !== null && tagId !== material.tag_id
  const tagSwapped = tagChanged && tagId !== ''
  const type = types.find((t) => t.id === typeId)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (typeId === null) return

    const fields = {
      alt_name: name.trim(),
      material_type_id: typeId,
      production_date: production,
      info: info.trim(),
    }

    setBusy(true)
    setError(null)
    try {
      const saved = material
        ? // The server records a passed inspection whenever a new tag ID is
          // sent, so it is only sent when the tag was actually changed.
          await updateMaterial(material.id, { ...fields, tag_id: tagChanged ? tagId : undefined })
        : await createMaterial({
            ...fields,
            tag_id: tagId || undefined,
            // Today is left out so the server records the current time.
            initial_check_date: firstCheck === today() ? undefined : firstCheck,
          })
      onSaved(saved)
    } catch (err) {
      const duplicate =
        err instanceof ApiError && (err.status === 409 || /duplicate|unique/i.test(err.message))
      setError(
        duplicate
          ? 'Diese Tag-ID gibt es in dieser Organisation schon.'
          : 'Das Material konnte nicht gespeichert werden.',
      )
      setBusy(false)
    }
  }

  const title = material ? 'Material bearbeiten' : 'Neues Material'

  if (types.length === 0) {
    return (
      <Modal open title={title} onClose={onClose}>
        <EmptyState
          icon="category"
          title="Erst einen Materialtyp anlegen"
          action={
            can('admin') && (
              <Button icon="library-add" href={link(path('/typen'))} onClick={onClose}>
                Zu den Materialtypen
              </Button>
            )
          }
        >
          <p>
            Jedes Teil gehört zu einem Materialtyp, zum Beispiel „HMS-Karabiner“. Der Typ legt fest,
            wie oft geprüft wird.
            {!can('admin') && ' Bitte eine Admin-Person, einen anzulegen.'}
          </p>
        </EmptyState>
      </Modal>
    )
  }

  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} busy={busy} icon="check">
            {material ? 'Speichern' : 'Anlegen'}
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit}>
        <TagField
          label="Tag-ID"
          hint={
            tagSwapped
              ? undefined
              : 'Vom NFC-Tag, QR- oder Data-Matrix-Code. Scannen oder eintippen. Leer lassen, wenn das Teil keinen Tag hat.'
          }
          value={tag}
          onChange={setTag}
          minLength={5}
          maxLength={100}
        />
        {tagSwapped && (
          <Notice variant="info">
            Beim Tausch des Tags wird automatisch eine bestandene Prüfung mit heutigem Datum
            eingetragen.
          </Notice>
        )}
        <TextField
          label="Bezeichnung"
          placeholder="z. B. HMS 3 oder Gurt Kinder M"
          hint="Optional. Ohne Bezeichnung wird die Tag-ID angezeigt."
          value={name}
          onChange={setName}
          maxLength={100}
        />
        <div className="stack gear-tight">
          <SelectField
            label="Materialtyp"
            placeholder="Bitte wählen"
            options={types.map((t) => ({ value: t.id, label: t.name }))}
            value={typeId}
            onChange={setTypeId}
            required
          />
          {type && (
            <p className="field-note">
              {intervalLabel(type.check_interval_days)}
              {type.lifespan_years ? ` · Lebensdauer ${type.lifespan_years} Jahre` : ''}
            </p>
          )}
        </div>
        <div className="gear-form-row">
          <TextField
            label="Hergestellt im"
            type="month"
            max={today().slice(0, 7)}
            value={production}
            onChange={setProduction}
          />
          {!material && (
            <TextField
              label="Letzte Prüfung"
              type="date"
              max={today()}
              value={firstCheck}
              onChange={setFirstCheck}
              required
            />
          )}
        </div>
        {!material && (
          <p className="field-note gear-form-note">
            Das Teil wird mit einer bestandenen Prüfung an diesem Tag angelegt.
          </p>
        )}
        <TextField
          label="Notiz"
          placeholder="z. B. Lagerort"
          value={info}
          onChange={setInfo}
          maxLength={500}
        />
        {error && <Notice variant="error">{error}</Notice>}
      </form>
    </Modal>
  )
}
