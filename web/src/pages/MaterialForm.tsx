import { useId, useState, type FormEvent } from 'react'
import { ApiError, createMaterial, updateMaterial } from '../api'
import { signal } from '../feedback'
import { useCollections } from '../hooks'
import { today } from '../format'
import { TagField } from '../scan/TagField'
import { parseProductCode } from '../scanner/productCode'
import { useSession } from '../session'
import type { MaterialDetail, MaterialSummary, MaterialType } from '../types'
import { Button, EmptyState, IconButton, Menu, Modal, Notice, SelectField, TextField } from '../ui'
import { useDiscardGuard } from './gear/discardGuard'
import { NewTypeFlow } from './gear/NewTypeFlow'
import { intervalLabel } from './gear/status'

export interface MaterialFormProps {
  types: MaterialType[]
  /** The material to edit, or null to create a new one. */
  material: MaterialSummary | null
  /** Tag ID to start a new material with, e.g. one that was just scanned. */
  initialTag?: string
  /** Collection a new material starts in, e.g. from the guided setup. */
  initialCollectionId?: number
  /** Material type a new material starts with. */
  initialTypeId?: number
  /** Plays the success or error tone when new gear is created or fails. */
  sound?: boolean
  onClose: () => void
  onSaved: (material: MaterialDetail) => void
}

/**
 * Dialog (a bottom sheet on phones) to create a piece of gear or edit its
 * master data. Closing it with changes asks first.
 */
export function MaterialForm({
  types: givenTypes,
  material,
  initialTag,
  initialCollectionId,
  initialTypeId,
  sound = false,
  onClose,
  onSaved,
}: MaterialFormProps) {
  const { can } = useSession()
  const collections = useCollections()
  // Types created from this form, until the caller loads the list again.
  const [added, setAdded] = useState<MaterialType[]>([])
  const types = [...givenTypes, ...added.filter((a) => !givenTypes.some((t) => t.id === a.id))]
  const [newType, setNewType] = useState<'catalog' | 'own' | null>(null)
  const formId = useId()
  // New gear scanned by a manufacturer's code starts with what the code says.
  const [fromCode] = useState(() => (material || !initialTag ? null : parseProductCode(initialTag.trim())))
  const [start] = useState(() => ({
    tag: material?.tag_id ?? initialTag ?? '',
    serial: material?.serial_number ?? fromCode?.serial ?? '',
    name: material?.alt_name ?? '',
    typeId:
      material?.material_type_id ??
      (initialTypeId !== undefined && givenTypes.some((t) => t.id === initialTypeId)
        ? initialTypeId
        : givenTypes.length === 1
          ? givenTypes[0].id
          : null),
    // 0 is no collection.
    collectionId: material ? (material.collection_id ?? 0) : (initialCollectionId ?? 0),
    production:
      material?.production_date ??
      (fromCode && fromCode.produced <= today().slice(0, 7) ? fromCode.produced : ''),
    firstUse: material?.first_use_date ?? '',
    info: material?.info ?? '',
    firstCheck: today(),
  }))
  const [tag, setTag] = useState(start.tag)
  const [serial, setSerial] = useState(start.serial)
  const [name, setName] = useState(start.name)
  const [typeId, setTypeId] = useState<number | null>(start.typeId)
  const [collectionId, setCollectionId] = useState(start.collectionId)
  const [production, setProduction] = useState(start.production)
  const [firstUse, setFirstUse] = useState(start.firstUse)
  const [info, setInfo] = useState(start.info)
  const [firstCheck, setFirstCheck] = useState(start.firstCheck)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const dirty =
    tag.trim() !== start.tag.trim() ||
    serial.trim() !== start.serial.trim() ||
    name.trim() !== start.name.trim() ||
    typeId !== start.typeId ||
    collectionId !== start.collectionId ||
    production !== start.production ||
    firstUse !== start.firstUse ||
    info.trim() !== start.info.trim() ||
    firstCheck !== start.firstCheck
  const { requestClose, attach, prompt: discardPrompt } = useDiscardGuard(dirty && !busy, onClose)

  const tagId = tag.trim()
  const tagChanged = material !== null && tagId !== material.tag_id
  const tagSwapped = tagChanged && tagId !== ''
  const type = types.find((t) => t.id === typeId)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (typeId === null) return

    const fields = {
      // On an edit sent only when it changed, so it never undoes a change made meanwhile.
      serial_number: !material
        ? serial.trim() || undefined
        : serial.trim() !== start.serial.trim()
          ? serial.trim()
          : undefined,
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
          // Likewise the collection, so an edit never undoes a move made meanwhile.
          await updateMaterial(material.id, {
            ...fields,
            tag_id: tagChanged ? tagId : undefined,
            // Like the serial number: a copy stored by an older version lacks it.
            first_use_date: firstUse !== start.firstUse ? firstUse : undefined,
            collection_id: collectionId !== start.collectionId ? collectionId : undefined,
          })
        : await createMaterial({
            ...fields,
            tag_id: tagId || undefined,
            first_use_date: firstUse || undefined,
            collection_id: collectionId || undefined,
            // Today is left out so the server records the current time.
            initial_check_date: firstCheck === today() ? undefined : firstCheck,
          })
      if (sound && !material) signal('success')
      onSaved(saved)
    } catch (err) {
      if (sound && !material) signal('error')
      const duplicate =
        err instanceof ApiError && (err.status === 409 || /duplicate|unique/i.test(err.message))
      setError(duplicate ? 'Diese Tag-ID gibt es schon.' : 'Nicht gespeichert.')
      setBusy(false)
    }
  }

  const title = material ? 'Material bearbeiten' : 'Neues Material'
  const typeFlow = newType && (
    <NewTypeFlow
      start={newType}
      onClose={() => setNewType(null)}
      onCreated={(created) => {
        setAdded((list) => [...list, created])
        setTypeId(created.id)
        setNewType(null)
      }}
    />
  )

  if (types.length === 0) {
    return (
      <Modal open title={title} onClose={onClose}>
        <EmptyState
          icon="category"
          title={can('admin') ? 'Erst einen Materialtyp anlegen' : 'Noch kein Materialtyp, Admins legen ihn an'}
          action={
            can('admin') && (
              <div className="actions gear-center">
                <Button icon="menu-book" onClick={() => setNewType('catalog')}>
                  Aus Katalog
                </Button>
                <Button variant="tonal" icon="add" onClick={() => setNewType('own')}>
                  Neuer Typ
                </Button>
              </div>
            )
          }
        />
        {typeFlow}
      </Modal>
    )
  }

  return (
    <Modal
      open
      title={title}
      onClose={requestClose}
      footer={
        <>
          <Button variant="text" onClick={requestClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} busy={busy} icon="check">
            {material ? 'Speichern' : 'Anlegen'}
          </Button>
        </>
      }
    >
      <form id={formId} ref={attach} className="stack gear-form" onSubmit={submit}>
        <TagField
          label="Tag-ID"
          placeholder="leer = ohne Tag"
          value={tag}
          onChange={setTag}
          minLength={5}
          maxLength={100}
        />
        {tagSwapped && <Notice variant="info">Neuer Tag: wird als bestandene Prüfung eingetragen.</Notice>}
        <TextField
          label="Bezeichnung"
          placeholder="z. B. HMS 3"
          value={name}
          onChange={setName}
          maxLength={100}
        />
        <TextField
          label="Seriennummer"
          placeholder="vom Hersteller, optional"
          value={serial}
          onChange={setSerial}
          maxLength={100}
          hint={fromCode?.serial && serial === fromCode.serial ? 'Aus dem Herstellercode gelesen' : undefined}
        />
        <div className="stack gear-tight">
        <div className="gear-field-with-action">
          <SelectField
            label="Materialtyp"
            placeholder="Bitte wählen"
            options={types.map((t) => ({ value: t.id, label: t.name }))}
            value={typeId}
            onChange={setTypeId}
            required
          />
          {can('admin') && (
            <Menu
              label="Typ anlegen"
              align="end"
              items={[
                { key: 'catalog', label: 'Aus Katalog', icon: 'menu-book', onSelect: () => setNewType('catalog') },
                { key: 'own', label: 'Neuer Typ', icon: 'add', onSelect: () => setNewType('own') },
              ]}
              trigger={(props) => <IconButton icon="add" label="Typ anlegen" variant="tonal" {...props} />}
            />
          )}
        </div>
        {type && (
          <p className="field-note">
            {intervalLabel(type.check_interval_days)}
            {type.lifespan_years
              ? ` · ${type.lifespan_years} J. Lebensdauer${type.lifespan_from === 'first_use' ? ' ab Erstbenutzung' : ''}`
              : ''}
          </p>
        )}
        </div>
        {((collections?.length ?? 0) > 0 || start.collectionId !== 0) && (
          <SelectField
            label="Sammlung"
            options={[
              { value: 0, label: 'Keine Sammlung' },
              ...(collections ?? []).map((c) => ({ value: c.id, label: c.name })),
              // The collection the gear is in, while the list is still loading.
              ...(material?.collection_id &&
              !(collections ?? []).some((c) => c.id === material.collection_id)
                ? [{ value: material.collection_id, label: material.collection_name ?? 'Sammlung' }]
                : []),
            ]}
            value={collectionId}
            onChange={setCollectionId}
          />
        )}
        <div className="gear-pair">
          <TextField
            label="Hergestellt"
            type="month"
            max={today().slice(0, 7)}
            value={production}
            onChange={setProduction}
          />
          <TextField
            label="Erstbenutzung"
            type="date"
            min={production ? `${production}-01` : undefined}
            max={today()}
            value={firstUse}
            onChange={setFirstUse}
          />
        </div>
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
        <TextField label="Notiz" placeholder="z. B. Lagerort" value={info} onChange={setInfo} maxLength={500} />
        {error && <Notice variant="error">{error}</Notice>}
      </form>
      {typeFlow}
      {discardPrompt}
    </Modal>
  )
}
