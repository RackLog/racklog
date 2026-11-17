import { useId, useState, type FormEvent } from 'react'
import {
  addMaterialToGroup,
  createMaterialGroup,
  findMaterialByTag,
  mergeMaterialGroups,
} from '../api'
import { materialName } from '../format'
import { TagField } from '../scan/TagField'
import type { MaterialDetail, MaterialSummary } from '../types'
import { Button, Modal, Notice } from '../ui'

export interface LinkMaterialProps {
  /** The material the dialog was opened from. */
  material: MaterialDetail
  onClose: () => void
  /** Called with the name of the piece that was linked. */
  onLinked: (otherName: string) => void
}

/**
 * Dialog that puts another piece of gear into the same group as `material`,
 * e.g. the two carabiners of a lanyard. The other piece is named by its tag.
 */
export function LinkMaterial({ material, onClose, onLinked }: LinkMaterialProps) {
  const formId = useId()
  const [tag, setTag] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Set when both pieces are in different groups and the user must confirm.
  const [merge, setMerge] = useState<MaterialSummary | null>(null)

  async function link(other: MaterialSummary, confirmedMerge: boolean) {
    const own = material.group_id
    const theirs = other.group_id

    if (own !== undefined && theirs !== undefined) {
      if (!confirmedMerge) {
        setMerge(other)
        return
      }
      await mergeMaterialGroups(theirs, own)
    } else if (own !== undefined) {
      await addMaterialToGroup(other.id, own)
    } else if (theirs !== undefined) {
      await addMaterialToGroup(material.id, theirs)
    } else {
      // Groups have no visible name, so any unique one will do.
      const group = await createMaterialGroup(`Gruppe ${Date.now()}`)
      await addMaterialToGroup(material.id, group.id)
      await addMaterialToGroup(other.id, group.id)
    }
    onLinked(materialName(other))
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch {
      setError('Das Material konnte nicht verknüpft werden.')
    } finally {
      setBusy(false)
    }
  }

  function find(value: string) {
    void run(async () => {
      const other = await findMaterialByTag(value.trim())
      if (!other) {
        setError('Zu dieser Tag-ID gibt es in dieser Organisation kein Material.')
      } else if (other.id === material.id) {
        setError('Das ist dasselbe Material.')
      } else if (!other.active) {
        setError(`„${materialName(other)}“ ist inaktiv und kann nicht verknüpft werden.`)
      } else if (other.group_id !== undefined && other.group_id === material.group_id) {
        setError(`„${materialName(other)}“ gehört schon dazu.`)
      } else {
        await link(other, false)
      }
    })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    find(tag)
  }

  if (merge) {
    return (
      <Modal
        open
        title="Gruppen zusammenlegen"
        onClose={onClose}
        footer={
          <>
            <Button variant="text" onClick={() => setMerge(null)} disabled={busy}>
              Zurück
            </Button>
            <Button onClick={() => void run(() => link(merge, true))} busy={busy}>
              Zusammenlegen
            </Button>
          </>
        }
      >
        <p className="confirm-text">
          „{materialName(merge)}“ gehört schon zu einer anderen Gruppe. Beim Zusammenlegen kommen
          alle Teile dieser Gruppe zu „{materialName(material)}“ dazu.
        </p>
        {error && <Notice variant="error">{error}</Notice>}
      </Modal>
    )
  }

  return (
    <Modal
      open
      title="Material verknüpfen"
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} busy={busy} icon="add-link">
            Verknüpfen
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit}>
        <TagField
          label="Tag-ID des anderen Materials"
          hint={`Scanne den Tag oder gib die Tag-ID ein. Das Teil wird mit „${materialName(material)}“ zu einer Gruppe verbunden.`}
          value={tag}
          onChange={setTag}
          // A scanned tag is looked up right away.
          onScan={(scanned) => {
            setTag(scanned)
            find(scanned)
          }}
          required
        />
        {error && <Notice variant="error">{error}</Notice>}
      </form>
    </Modal>
  )
}
