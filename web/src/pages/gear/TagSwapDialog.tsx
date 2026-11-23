import { useId, useState, type FormEvent } from 'react'
import { ApiError, setMaterialTag } from '../../api'
import { materialName } from '../../format'
import { TagScanButtons } from '../../scan/TagScanButtons'
import type { MaterialDetail } from '../../types'
import { Button, Modal, Notice, TextField } from '../../ui'

export interface TagSwapDialogProps {
  material: MaterialDetail
  onClose: () => void
  onSaved: (saved: MaterialDetail) => void
}

/**
 * Puts another tag on a piece of gear and changes nothing else: the worn
 * sticker becomes an NFC chip, a serial number becomes a code. The new tag
 * is scanned, read by NFC or typed.
 */
export function TagSwapDialog({ material, onClose, onSaved }: TagSwapDialogProps) {
  const formId = useId()
  const [tag, setTag] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const tagId = tag.trim()
  const same = tagId !== '' && tagId === material.tag_id

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (same) return
    setBusy(true)
    setError(null)
    try {
      onSaved(await setMaterialTag(material.id, tagId))
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 409
          ? 'Dieser Tag gehört schon zu anderem Material.'
          : 'Tag nicht gewechselt.',
      )
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title="Tag wechseln"
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} busy={busy} icon="swap" disabled={tagId.length < 5 || same}>
            Wechseln
          </Button>
        </>
      }
    >
      <form id={formId} className="stack gear-form" onSubmit={submit}>
        <dl className="gear-tag-swap">
          {material.alt_name && <dt>{materialName(material)}</dt>}
          <dd>
            Bisher: {material.tag_id ? <span className="gear-mono">{material.tag_id}</span> : 'ohne Tag'}
          </dd>
        </dl>
        <div className="actions">
          <TagScanButtons size="lg" onTag={(scanned) => { setTag(scanned); setError(null) }} />
        </div>
        <TextField
          label="Neuer Tag"
          placeholder="scannen oder eintippen"
          icon="sell"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          value={tag}
          onChange={setTag}
          minLength={5}
          maxLength={100}
          required
        />
        {same && <Notice variant="info">Das ist der bisherige Tag.</Notice>}
        {!same && tagId.length >= 5 && (
          <Notice variant="info">Der Wechsel wird als bestandene Prüfung eingetragen.</Notice>
        )}
        {error && <Notice variant="error">{error}</Notice>}
      </form>
    </Modal>
  )
}
