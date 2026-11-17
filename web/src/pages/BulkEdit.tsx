import { useState, type FormEvent } from 'react'
import { bulkUpdateMaterials, findMaterialByTag } from '../api'
import { formatDate, materialName, today } from '../format'
import { useMaterialTypes } from '../hooks'
import { link } from '../route'
import { TagField } from '../scan/TagField'
import { useSession } from '../session'
import type { MaterialSummary } from '../types'
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Notice,
  PageHeader,
  SelectField,
  TextField,
  useSnackbar,
} from '../ui'
import { StateTile } from './gear/bits'
import { invalidateGearList } from './gear/listStore'
import { gearStatus } from './gear/status'
import { pieces } from './gear/util'

/**
 * Changes type, production date or note of several pieces of gear at once.
 * The gear is collected by scanning or typing tag IDs; a scanned tag is
 * added right away, so a whole box can be scanned in one go.
 */
export function BulkEdit() {
  const { path } = useSession()
  const snackbar = useSnackbar()
  const types = useMaterialTypes()
  const [items, setItems] = useState<MaterialSummary[]>([])
  const [tag, setTag] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  const [typeId, setTypeId] = useState<number | 'keep'>('keep')
  const [production, setProduction] = useState('')
  const [info, setInfo] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  async function add(value: string) {
    const wanted = value.trim()
    if (!wanted) return

    setAdding(true)
    setAddError(null)
    try {
      const match = await findMaterialByTag(wanted)
      if (!match) {
        setAddError(`Zur Tag-ID „${wanted}“ gibt es in dieser Organisation kein Material.`)
      } else if (items.some((item) => item.id === match.id)) {
        setAddError(`„${materialName(match)}“ ist schon in der Liste.`)
      } else {
        setItems((list) => [match, ...list])
        setTag('')
        navigator.vibrate?.(30)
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
        production_date: production || undefined,
        info: info.trim() || undefined,
      })
      snackbar.show(`${pieces(count)} geändert.`)
      invalidateGearList()
      setConfirming(false)
      setItems([])
      setTypeId('keep')
      setProduction('')
      setInfo('')
    } catch {
      setSaveError('Die Änderung konnte nicht gespeichert werden.')
    } finally {
      setSaving(false)
    }
  }

  const changes = [
    newType && `Materialtyp wird „${newType.name}“`,
    production && `Herstellungsdatum wird ${production.split('-').reverse().join('.')}`,
    info.trim() && `Notiz wird „${info.trim()}“`,
  ].filter(Boolean)

  return (
    <>
      <PageHeader
        title="Mehrere Teile ändern"
        back={{ href: link(path('/material')), label: 'Material' }}
        subtitle="Sammle die Teile, indem du sie scannst oder ihre Tag-ID eingibst. Danach legst du fest, was sich bei allen ändert."
      />

      <Card title="1. Teile sammeln" subtitle={items.length > 0 ? `${pieces(items.length)} gesammelt` : undefined}>
        <form className="stack" onSubmit={submitTag}>
          <TagField
            label="Tag-ID"
            hint="Ein gescannter Tag kommt sofort in die Liste."
            value={tag}
            onChange={setTag}
            // A scanned tag is added right away, without pressing the button.
            onScan={(scanned) => void add(scanned)}
          />
          {addError && <Notice variant="error">{addError}</Notice>}
          <div className="actions">
            <Button type="submit" variant="tonal" icon="playlist-add" busy={adding} disabled={!tag.trim()}>
              Hinzufügen
            </Button>
            {items.length > 0 && (
              <Button variant="text" onClick={() => setItems([])}>
                Liste leeren
              </Button>
            )}
          </div>
        </form>

        {items.length === 0 ? (
          <EmptyState icon="checklist" title="Noch keine Teile">
            <p>Scanne den ersten Tag oder tippe eine Tag-ID ein.</p>
          </EmptyState>
        ) : (
          <ul className="gear-rows" aria-label="Gesammelte Teile">
            {items.map((item) => (
              <li key={item.id} className="gear-row">
                <span className="gear-row-link">
                  <StateTile state={gearStatus(item, types?.find((t) => t.id === item.material_type_id)).state} />
                  <span className="gear-row-text">
                    <span className="gear-row-title">{materialName(item)}</span>
                    <span className="gear-row-meta">
                      {item.material_type_name}
                      {item.tag_id && (
                        <>
                          {' · '}
                          <span className="gear-mono">{item.tag_id}</span>
                        </>
                      )}
                    </span>
                    <span className="gear-row-check">Geprüft {formatDate(item.last_check_date)}</span>
                  </span>
                </span>
                <IconButton
                  icon="close"
                  className="gear-row-action"
                  label={`${materialName(item)} entfernen`}
                  onClick={() => setItems((list) => list.filter((other) => other.id !== item.id))}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>

      {items.length > 0 && (
        <Card title="2. Änderung festlegen" subtitle="Leere Felder bleiben bei allen Teilen, wie sie sind.">
          <form className="stack" onSubmit={review}>
            <SelectField<number | 'keep'>
              label="Materialtyp"
              options={[
                { value: 'keep', label: 'Nicht ändern' },
                ...(types ?? []).map((t) => ({ value: t.id, label: t.name })),
              ]}
              value={typeId}
              onChange={setTypeId}
            />
            <div className="gear-form-row">
              <TextField
                label="Hergestellt im"
                type="month"
                max={today().slice(0, 7)}
                value={production}
                onChange={setProduction}
              />
              <TextField label="Notiz" value={info} onChange={setInfo} maxLength={500} />
            </div>
            <div className="actions">
              <Button type="submit" size="lg" disabled={nothingToChange} icon="check">
                {pieces(items.length)} ändern
              </Button>
            </div>
          </form>
        </Card>
      )}

      <ConfirmDialog
        open={confirming}
        title={`${pieces(items.length)} ändern?`}
        confirmLabel="Ändern"
        busy={saving}
        error={saveError}
        onConfirm={() => void apply()}
        onCancel={() => setConfirming(false)}
      >
        {changes.join(', ')}. Das gilt für alle {pieces(items.length)} in der Liste.
      </ConfirmDialog>
    </>
  )
}
