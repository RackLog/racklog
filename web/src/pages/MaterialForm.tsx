import { useId, useState, type FormEvent } from 'react'
import { ApiError, createMaterial, updateMaterial } from '../api'
import { today } from '../format'
import { link } from '../route'
import { TagField } from '../scan/TagField'
import type { MaterialDetail, MaterialSummary, MaterialType } from '../types'
import { Button, Modal, Notice, SelectField, TextField } from '../ui'

export interface MaterialFormProps {
  types: MaterialType[]
  /** The material to edit, or null to create a new one. */
  material: MaterialSummary | null
  /** Tag ID to start a new material with, e.g. one that was just scanned. */
  initialTag?: string
  onClose: () => void
  onSaved: (material: MaterialDetail) => void
}

/** Dialog to create a piece of gear or to edit its master data. */
export function MaterialForm({ types, material, initialTag, onClose, onSaved }: MaterialFormProps) {
  const formId = useId()
  const [uuid, setUuid] = useState(material?.uuid ?? initialTag ?? '')
  const [name, setName] = useState(material?.alt_name ?? '')
  const [typeId, setTypeId] = useState<number | null>(material?.material_type_id ?? null)
  const [production, setProduction] = useState(material?.production_date ?? '')
  const [info, setInfo] = useState(material?.info ?? '')
  const [firstCheck, setFirstCheck] = useState(today())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const tagId = uuid.trim()
  const tagChanged = material !== null && tagId !== material.uuid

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
        ? // The server records a passed inspection whenever a tag ID is sent,
          // so it is only sent when the tag was actually swapped.
          await updateMaterial(material.id, { ...fields, uuid: tagChanged ? tagId : undefined })
        : await createMaterial({
            ...fields,
            uuid: tagId,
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
        <Notice>
          Lege zuerst einen <a href={link('/typen')}>Materialtyp</a> an, zum Beispiel „Karabiner“.
        </Notice>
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
        <TagField
          label="Tag-ID"
          hint={
            tagChanged
              ? 'Beim Tausch des Tags wird eine bestandene Prüfung mit heutigem Datum eingetragen.'
              : 'Die Kennung vom NFC-Tag, QR- oder Data-Matrix-Code.'
          }
          value={uuid}
          onChange={setUuid}
          minLength={5}
          maxLength={40}
          required
        />
        <TextField label="Bezeichnung" value={name} onChange={setName} maxLength={100} />
        <SelectField
          label="Materialtyp"
          placeholder="Bitte wählen"
          options={types.map((t) => ({ value: t.id, label: t.name }))}
          value={typeId}
          onChange={setTypeId}
          required
        />
        <TextField
          label="Herstellungsdatum"
          type="month"
          max={today().slice(0, 7)}
          value={production}
          onChange={setProduction}
        />
        <TextField label="Notiz" value={info} onChange={setInfo} maxLength={500} />
        {!material && (
          <TextField
            label="Letzte Prüfung"
            hint="Das Material wird mit einer bestandenen Prüfung an diesem Tag angelegt."
            type="date"
            max={today()}
            value={firstCheck}
            onChange={setFirstCheck}
            required
          />
        )}
        {error && <Notice variant="error">{error}</Notice>}
      </form>
    </Modal>
  )
}
