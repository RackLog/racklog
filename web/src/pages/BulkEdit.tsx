import { useState, type FormEvent } from 'react'
import { bulkUpdateMaterials, findMaterialByTag } from '../api'
import { materialName, today } from '../format'
import { useMaterialTypes } from '../hooks'
import { link } from '../route'
import { TagField } from '../scan/TagField'
import type { MaterialSummary } from '../types'
import { Button, Card, List, ListItem, Notice, SelectField, TextField } from '../ui'

/**
 * Changes type, production date or note of several pieces of gear at once.
 * The gear is collected by scanning or typing tag IDs.
 */
export function BulkEdit() {
  const types = useMaterialTypes()
  const [items, setItems] = useState<MaterialSummary[]>([])
  const [tag, setTag] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  const [typeId, setTypeId] = useState<number | 'keep'>('keep')
  const [production, setProduction] = useState('')
  const [info, setInfo] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [updated, setUpdated] = useState<number | null>(null)

  async function add(value: string) {
    const wanted = value.trim()
    if (!wanted) return

    setAdding(true)
    setAddError(null)
    setUpdated(null)
    try {
      const match = await findMaterialByTag(wanted)
      if (!match) {
        setAddError(`Zur Tag-ID „${wanted}“ gibt es in dieser Organisation kein Material.`)
      } else if (items.some((item) => item.id === match.id)) {
        setAddError(`„${materialName(match)}“ ist schon in der Liste.`)
      } else {
        setItems((list) => [...list, match])
        setTag('')
      }
    } catch {
      setAddError('Das Material konnte nicht gesucht werden.')
    } finally {
      setAdding(false)
    }
  }

  function submitTag(event: FormEvent) {
    event.preventDefault()
    void add(tag)
  }

  const nothingToChange = typeId === 'keep' && !production && !info.trim()

  async function apply(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setSaveError(false)
    setAddError(null)
    setUpdated(null)
    try {
      const count = await bulkUpdateMaterials({
        uuids: items.map((item) => item.uuid),
        material_type_id: typeId === 'keep' ? undefined : typeId,
        production_date: production || undefined,
        info: info.trim() || undefined,
      })
      setUpdated(count)
      setItems([])
    } catch {
      setSaveError(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <a className="back" href={link('/material')}>
        ← Material
      </a>

      <Card title="Mehrere Teile ändern">
        <p className="muted">
          Sammle zuerst die Teile, indem du sie scannst oder ihre Tag-ID eingibst. Danach legst du
          fest, was bei allen geändert wird.
        </p>
        <form className="stack" onSubmit={submitTag}>
          <TagField
            label="Tag-ID hinzufügen"
            value={tag}
            onChange={setTag}
            // A scanned tag is added right away, without pressing the button.
            onScan={(scanned) => void add(scanned)}
          />
          {addError && <Notice variant="error">{addError}</Notice>}
          <div className="actions">
            <Button type="submit" variant="secondary" busy={adding} disabled={!tag.trim()}>
              Hinzufügen
            </Button>
          </div>
        </form>

        {items.length > 0 && (
          <List>
            {items.map((item) => (
              <ListItem
                key={item.id}
                title={materialName(item)}
                detail={`${item.material_type_name} · ${item.uuid}`}
                actions={
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setItems((list) => list.filter((other) => other.id !== item.id))}
                  >
                    Entfernen
                  </Button>
                }
              />
            ))}
          </List>
        )}
      </Card>

      {updated !== null && (
        <Notice variant="success">
          {updated} {updated === 1 ? 'Teil' : 'Teile'} geändert.
        </Notice>
      )}

      {items.length > 0 && (
        <Card title={`Änderung für ${items.length} ${items.length === 1 ? 'Teil' : 'Teile'}`}>
          <form className="stack" onSubmit={apply}>
            <p className="muted">Leere Felder bleiben bei allen Teilen unverändert.</p>
            <SelectField<number | 'keep'>
              label="Materialtyp"
              options={[
                { value: 'keep', label: 'Nicht ändern' },
                ...(types ?? []).map((t) => ({ value: t.id, label: t.name })),
              ]}
              value={typeId}
              onChange={setTypeId}
            />
            <TextField
              label="Herstellungsdatum"
              type="month"
              max={today().slice(0, 7)}
              value={production}
              onChange={setProduction}
            />
            <TextField label="Notiz" value={info} onChange={setInfo} maxLength={500} />
            {saveError && <Notice variant="error">Die Änderung konnte nicht gespeichert werden.</Notice>}
            <div className="actions">
              <Button type="submit" busy={saving} disabled={nothingToChange}>
                Ändern
              </Button>
            </div>
          </form>
        </Card>
      )}
    </>
  )
}
