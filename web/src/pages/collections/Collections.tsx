import { useEffect, useId, useState, type FormEvent } from 'react'
import { ApiError, createCollection, deleteCollection, listCollections, orderCollections, updateCollection } from '../../api'
import { link } from '../../route'
import { useSession } from '../../session'
import type { Collection } from '../../types'
import {
  Button,
  ColorPicker,
  ConfirmDialog,
  EmptyState,
  Icon,
  IconButton,
  Menu,
  Modal,
  Notice,
  PageHeader,
  Skeleton,
  TextField,
  useSnackbar,
} from '../../ui'
import { GearLine, LoadFailed } from '../gear/bits'
import { joinParts } from '../gear/joinParts'
import { pieces } from '../gear/util'

/** The list link to the gear of a collection, or of none. */
const gearLink = (path: (to: string) => string, id: number | 'none'): string =>
  link(`${path('/material')}?sammlung=${id === 'none' ? 'keine' : id}`)

/**
 * The collections of the organization, in their order: name and how much
 * gear is in each, with a link to that gear. Everyone reads them; admins
 * add, rename, color, reorder and delete them.
 */
export function Collections() {
  const { can, path } = useSession()
  const canEdit = can('admin')
  const snackbar = useSnackbar()
  const [collections, setCollections] = useState<Collection[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [version, setVersion] = useState(0)
  // null: closed. 'new' or the collection being edited.
  const [editing, setEditing] = useState<Collection | 'new' | null>(null)
  const [deleting, setDeleting] = useState<Collection | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    listCollections()
      .then((list) => {
        if (cancelled) return
        setCollections(list)
        setLoadFailed(false)
      })
      .catch(() => !cancelled && setLoadFailed(true))
    return () => {
      cancelled = true
    }
  }, [version])

  const reload = () => setVersion((v) => v + 1)

  async function move(index: number, by: -1 | 1) {
    if (!collections) return
    const next = [...collections]
    const [moved] = next.splice(index, 1)
    next.splice(index + by, 0, moved)
    // Shown at once; the server's order follows.
    setCollections(next)
    try {
      await orderCollections(next.map((c) => c.id))
    } catch {
      snackbar.show('Reihenfolge nicht gespeichert.')
      reload()
    }
  }

  async function confirmDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await deleteCollection(deleting.id)
      snackbar.show(`„${deleting.name}“ gelöscht.`)
      setDeleting(null)
      reload()
    } catch {
      setDeleteError('Nicht gelöscht.')
    } finally {
      setDeleteBusy(false)
    }
  }

  const addButton = canEdit && (
    <Button icon="add" onClick={() => setEditing('new')}>
      Neue Sammlung
    </Button>
  )

  return (
    <>
      <PageHeader title="Sammlungen" actions={collections && collections.length > 0 ? addButton : undefined} />

      {loadFailed && !collections && <LoadFailed onRetry={reload} />}
      {collections === null && !loadFailed && (
        <ul className="gear-lines" aria-busy="true">
          {Array.from({ length: 3 }, (_, i) => (
            <li key={i} className="gear-line">
              <span className="gear-line-main">
                <span className="gear-line-title">
                  <Skeleton width="40%" />
                </span>
                <span className="gear-line-sub">
                  <Skeleton width="20%" />
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {collections?.length === 0 && (
        <EmptyState
          icon="widgets"
          title={canEdit ? 'Noch keine Sammlungen' : 'Noch keine Sammlungen, Admins legen sie an'}
          action={canEdit && <div className="actions gear-center">{addButton}</div>}
        />
      )}

      {collections && collections.length > 0 && (
        <ul className="gear-lines" aria-label="Sammlungen">
          {collections.map((c, index) => (
            <GearLine
              key={c.id}
              href={gearLink(path, c.id)}
              mark={
                c.color ? (
                  // The color of the collection, so it is recognized at a glance.
                  <span style={{ color: c.color, display: 'inline-flex' }}>
                    <Icon name="widgets" size={20} filled className="gear-mark" />
                  </span>
                ) : (
                  <Icon name="widgets" size={20} className="gear-mark gear-ink-neutral" />
                )
              }
              title={c.name}
              sub={joinParts(c.material_count > 0 ? pieces(c.material_count) : 'Leer')}
              action={
                canEdit && (
                  <Menu
                    label={`${c.name} bearbeiten`}
                    align="end"
                    items={[
                      { key: 'edit', label: 'Bearbeiten', icon: 'edit', onSelect: () => setEditing(c) },
                      ...(index > 0
                        ? [{ key: 'up', label: 'Nach oben', icon: 'expand-less' as const, onSelect: () => void move(index, -1) }]
                        : []),
                      ...(index < collections.length - 1
                        ? [{ key: 'down', label: 'Nach unten', icon: 'expand-more' as const, onSelect: () => void move(index, 1) }]
                        : []),
                      {
                        key: 'delete',
                        label: 'Löschen',
                        icon: 'delete',
                        onSelect: () => {
                          setDeleteError(null)
                          setDeleting(c)
                        },
                      },
                    ]}
                    trigger={(props) => <IconButton icon="more-vert" label={`${c.name} bearbeiten`} {...props} />}
                  />
                )
              }
            />
          ))}
          <GearLine
            href={gearLink(path, 'none')}
            mark={<Icon name="inventory" size={20} className="gear-mark gear-ink-neutral" />}
            title="Ohne Sammlung"
            sub="Material, das in keiner Sammlung ist"
          />
        </ul>
      )}

      {editing !== null && (
        <CollectionForm
          collection={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            snackbar.show(editing === 'new' ? `„${saved.name}“ angelegt.` : `„${saved.name}“ gespeichert.`)
            setEditing(null)
            reload()
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Sammlung löschen?"
        confirmLabel="Löschen"
        danger
        busy={deleteBusy}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      >
        „{deleting?.name}“ wird gelöscht.
        {deleting && deleting.material_count > 0 && ` ${pieces(deleting.material_count)} bleiben erhalten, dann ohne Sammlung.`}
      </ConfirmDialog>
    </>
  )
}

interface CollectionFormProps {
  /** The collection to edit, or null for a new one. */
  collection: Collection | null
  onClose: () => void
  onSaved: (collection: Collection) => void
}

/** Name and color of a collection. */
function CollectionForm({ collection, onClose, onSaved }: CollectionFormProps) {
  const formId = useId()
  const [name, setName] = useState(collection?.name ?? '')
  const [color, setColor] = useState(collection?.color ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const input = { name: name.trim(), color }
    if (!input.name) return
    setBusy(true)
    setError(null)
    try {
      onSaved(collection ? await updateCollection(collection.id, input) : await createCollection(input))
    } catch (err) {
      setError(err instanceof ApiError && err.status === 409 ? 'Diesen Namen gibt es schon.' : 'Nicht gespeichert.')
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title={collection ? 'Sammlung bearbeiten' : 'Neue Sammlung'}
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} busy={busy} icon="check">
            {collection ? 'Speichern' : 'Anlegen'}
          </Button>
        </>
      }
    >
      <form id={formId} className="stack gear-form" onSubmit={submit}>
        <TextField
          label="Name"
          placeholder="z. B. Kletterwald"
          value={name}
          onChange={setName}
          maxLength={100}
          required
          autoFocus
        />
        <ColorPicker label="Farbe der Sammlung" value={color} onChange={setColor} />
        {error && <Notice variant="error">{error}</Notice>}
      </form>
    </Modal>
  )
}
