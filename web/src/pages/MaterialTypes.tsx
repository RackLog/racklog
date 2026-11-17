import { useEffect, useId, useState, type FormEvent } from 'react'
import {
  createMaterialType,
  deleteMaterialType,
  listMaterialTypes,
  updateMaterialType,
} from '../api'
import { useSession } from '../session'
import type { MaterialType, MaterialTypeInput } from '../types'
import { Button, Card, ConfirmDialog, List, ListItem, Modal, Notice, TextField } from '../ui'

/**
 * Lists the material types of the current organization and lets the user add,
 * rename and delete them. Give it the organization as `key` so it reloads when
 * the organization changes.
 */
export function MaterialTypes() {
  const canEdit = useSession().can('admin')
  const [types, setTypes] = useState<MaterialType[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [version, setVersion] = useState(0)

  // 'new' opens the form empty, a type opens it for editing.
  const [editing, setEditing] = useState<MaterialType | 'new' | null>(null)
  const [deleting, setDeleting] = useState<MaterialType | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    listMaterialTypes()
      .then((list) => {
        if (cancelled) return
        setTypes(list)
        setLoadFailed(false)
      })
      .catch(() => !cancelled && setLoadFailed(true))
    return () => {
      cancelled = true
    }
  }, [version])

  const reload = () => setVersion((v) => v + 1)

  function askDelete(type: MaterialType) {
    setDeleteError(null)
    setDeleting(type)
  }

  async function confirmDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await deleteMaterialType(deleting.id)
      setDeleting(null)
      reload()
    } catch {
      setDeleteError(
        'Der Materialtyp konnte nicht gelöscht werden. Vermutlich wird er noch von Material verwendet.',
      )
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <Card
      title="Materialtypen"
      actions={
        canEdit && (
          <Button size="sm" onClick={() => setEditing('new')}>
            Neuer Typ
          </Button>
        )
      }
    >
      {loadFailed && <Notice variant="error">Die Materialtypen konnten nicht geladen werden.</Notice>}
      {types === null && !loadFailed && <p className="muted">Lädt …</p>}
      {types?.length === 0 && (
        <p className="muted">In dieser Organisation gibt es noch keine Materialtypen.</p>
      )}

      {types && types.length > 0 && (
        <List>
          {types.map((type) => (
            <ListItem
              key={type.id}
              title={type.name}
              detail={
                type.check_interval_days
                  ? `Prüfung alle ${type.check_interval_days} Tage`
                  : 'kein Prüfintervall'
              }
              actions={
                canEdit && <>
                  <Button variant="ghost" size="sm" onClick={() => setEditing(type)}>
                    Bearbeiten
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => askDelete(type)}>
                    Löschen
                  </Button>
                </>
              }
            />
          ))}
        </List>
      )}

      {editing && (
        <TypeForm
          type={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            reload()
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Materialtyp löschen"
        confirmLabel="Löschen"
        danger
        busy={deleteBusy}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      >
        „{deleting?.name}“ wird endgültig gelöscht.
      </ConfirmDialog>
    </Card>
  )
}

interface TypeFormProps {
  /** The type to edit, or null to create a new one. */
  type: MaterialType | null
  onClose: () => void
  onSaved: () => void
}

function TypeForm({ type, onClose, onSaved }: TypeFormProps) {
  const formId = useId()
  const [name, setName] = useState(type?.name ?? '')
  const [days, setDays] = useState(type?.check_interval_days?.toString() ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const input: MaterialTypeInput = { name: name.trim() }
    if (days !== '') input.check_interval_days = Number(days)

    setBusy(true)
    setError(null)
    try {
      if (type) await updateMaterialType(type.id, input)
      else await createMaterialType(input)
      onSaved()
    } catch {
      setError('Der Materialtyp konnte nicht gespeichert werden. Gibt es den Namen schon?')
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title={type ? 'Materialtyp bearbeiten' : 'Neuer Materialtyp'}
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
        <TextField
          label="Name"
          value={name}
          onChange={setName}
          minLength={2}
          maxLength={100}
          required
        />
        <TextField
          label="Prüfintervall in Tagen"
          hint="Leer lassen, wenn dieser Typ nicht regelmäßig geprüft wird."
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          value={days}
          onChange={setDays}
        />
        {error && <Notice variant="error">{error}</Notice>}
      </form>
    </Modal>
  )
}
