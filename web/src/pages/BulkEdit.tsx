import { useEffect, useState, type FormEvent } from 'react'
import { bulkUpdateMaterials, findMaterialByTag } from '../api'
import { signal } from '../feedback'
import { materialName, today } from '../format'
import { useCollections, useMaterialTypes } from '../hooks'
import { link } from '../route'
import { TagField } from '../scan/TagField'
import { useSession } from '../session'
import type { MaterialSummary } from '../types'
import {
  Button,
  ConfirmDialog,
  IconButton,
  Notice,
  PageHeader,
  SelectField,
  TextField,
  useSnackbar,
} from '../ui'
import { GearLine, StateMark } from './gear/bits'
import { clearBulkHandoff, handedToBulkEdit } from './gear/bulkHandoff'
import { joinParts } from './gear/joinParts'
import { useLeaveGuard } from './gear/discardGuard'
import { invalidateGearList } from './gear/listStore'
import { gearStatus } from './gear/status'
import { pieces, useAudioUnlock } from './gear/util'

/**
 * Changes type, collection, production date or note of several pieces of gear at once.
 * The gear is collected by scanning or typing tag IDs; a scanned tag is
 * added right away, so a whole box can be scanned in one go. Gear picked in
 * the list arrives already collected. Leaving the
 * page with collected gear or a change asks first.
 */
export function BulkEdit() {
  const { path } = useSession()
  const snackbar = useSnackbar()
  const types = useMaterialTypes()
  const collections = useCollections()
  // Gear picked in the list comes along; scanning adds more.
  const [items, setItems] = useState<MaterialSummary[]>(handedToBulkEdit)
  useEffect(clearBulkHandoff, [])
  const [tag, setTag] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  const [typeId, setTypeId] = useState<number | 'keep'>('keep')
  // 0 takes the gear out of its collection.
  const [collectionId, setCollectionId] = useState<number | 'keep'>('keep')
  const [production, setProduction] = useState('')
  const [info, setInfo] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  useAudioUnlock()
  const nothingToChange = typeId === 'keep' && collectionId === 'keep' && !production && !info.trim()
  const leavePrompt = useLeaveGuard(items.length > 0 || !nothingToChange || tag.trim() !== '')

  async function add(value: string) {
    const wanted = value.trim()
    if (!wanted) return

    setAdding(true)
    setAddError(null)
    try {
      const match = await findMaterialByTag(wanted)
      if (!match) {
        setAddError(`„${wanted}“ nicht gefunden.`)
        signal('error')
      } else if (items.some((item) => item.id === match.id)) {
        setAddError(`„${materialName(match)}“ ist schon in der Liste.`)
        signal('warning')
      } else {
        setItems((list) => [match, ...list])
        setTag('')
        signal('success')
      }
    } catch {
      setAddError('Suche fehlgeschlagen.')
      signal('error')
    } finally {
      setAdding(false)
    }
  }

  function submitTag(event: FormEvent) {
    event.preventDefault()
    void add(tag)
  }

  const newType = typeId === 'keep' ? undefined : types?.find((t) => t.id === typeId)

  function review(event: FormEvent) {
    event.preventDefault()
    setSaveError(null)
    setConfirming(true)
  }

  async function apply() {
    setSaving(true)
    setSaveError(null)
    try {
      const count = await bulkUpdateMaterials({
        uuids: items.map((item) => item.uuid),
        material_type_id: typeId === 'keep' ? undefined : typeId,
        collection_id: collectionId === 'keep' ? undefined : collectionId,
        production_date: production || undefined,
        info: info.trim() || undefined,
      })
      snackbar.show(`${pieces(count)} geändert.`)
      invalidateGearList()
      setConfirming(false)
      setItems([])
      setTypeId('keep')
      setCollectionId('keep')
      setProduction('')
      setInfo('')
    } catch {
      setSaveError('Nicht gespeichert.')
    } finally {
      setSaving(false)
    }
  }

  const changes = [
    newType && `Typ „${newType.name}“`,
    collectionId === 0 && 'aus der Sammlung nehmen',
    typeof collectionId === 'number' &&
      collectionId > 0 &&
      `Sammlung „${collections?.find((c) => c.id === collectionId)?.name ?? ''}“`,
    production && `hergestellt ${production.split('-').reverse().join('.')}`,
    info.trim() && `Notiz „${info.trim()}“`,
  ].filter(Boolean)

  return (
    <>
      <PageHeader
        title="Mehrere Teile ändern"
        back={{ href: link(path('/material')), label: 'Material' }}
        actions={
          <Button variant="tonal" icon="bolt" href={link(`${path("/multi")}?modus=aendern`)} className="gear-head-action">
            Multimodus
          </Button>
        }
      />

      <div className="gear-panel stack gear-tight">
        <form className="gear-tag-bare" onSubmit={submitTag}>
          <TagField
            label="Tag-ID hinzufügen"
            hideLabel
            placeholder="Tag-ID"
            value={tag}
            onChange={setTag}
            enterKeyHint="go"
            aria-busy={adding || undefined}
            // A scanned tag is added right away.
            onScan={(scanned) => void add(scanned)}
          />
        </form>
        {addError && <Notice variant="error">{addError}</Notice>}
        <form className="stack gear-tight" onSubmit={review}>
          <SelectField<number | 'keep'>
            label="Neuer Materialtyp"
            options={[
              { value: 'keep', label: 'unverändert' },
              ...(types ?? []).map((t) => ({ value: t.id, label: t.name })),
            ]}
            value={typeId}
            onChange={setTypeId}
          />
          {(collections?.length ?? 0) > 0 && (
            <SelectField<number | 'keep'>
              label="Sammlung"
              options={[
                { value: 'keep', label: 'unverändert' },
                ...(collections ?? []).map((c) => ({ value: c.id, label: c.name })),
                { value: 0, label: 'Keine Sammlung' },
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
            <TextField label="Notiz" placeholder="unverändert" value={info} onChange={setInfo} maxLength={500} />
          </div>
          <Button type="submit" size="lg" disabled={nothingToChange || items.length === 0} icon="check">
            {items.length > 0 ? `${pieces(items.length)} ändern` : 'Ändern'}
          </Button>
        </form>
      </div>

      <section className="gear-section" aria-labelledby="bulk-items-title">
        <h2 id="bulk-items-title" className="gear-section-title">
          {items.length > 0 ? pieces(items.length) : 'Noch keine Teile'}
          {items.length > 0 && (
            <Button variant="text" size="sm" className="gear-section-action" onClick={() => setItems([])}>
              Leeren
            </Button>
          )}
        </h2>
        {items.length > 0 && (
          <ul className="gear-lines" aria-label="Gesammelte Teile">
            {items.map((item) => (
              <GearLine
                key={item.id}
                mark={<StateMark state={gearStatus(item, types?.find((t) => t.id === item.material_type_id)).state} />}
                title={materialName(item)}
                sub={joinParts(
                  item.material_type_name,
                  item.alt_name && item.tag_id && <span className="gear-mono">{item.tag_id}</span>,
                )}
                action={
                  <IconButton
                    icon="close"
                    label={`${materialName(item)} entfernen`}
                    onClick={() => setItems((list) => list.filter((other) => other.id !== item.id))}
                  />
                }
              />
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={confirming}
        title={`${pieces(items.length)} ändern?`}
        confirmLabel="Ändern"
        busy={saving}
        error={saveError}
        onConfirm={() => void apply()}
        onCancel={() => setConfirming(false)}
      >
        {changes.join(', ')}.
      </ConfirmDialog>
      {leavePrompt}
    </>
  )
}
