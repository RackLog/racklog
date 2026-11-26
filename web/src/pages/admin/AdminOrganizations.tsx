import { useEffect, useState } from 'react'
import {
  deleteAdminOrganization,
  explainAdminError,
  listAdminOrganizations,
  listAdminUsers,
  setOrganizationOwner,
} from '../../adminApi'
import { formatDate } from '../../format'
import type { AdminOrganization, AdminUser } from '../../types'
import {
  Badge,
  Button,
  ButtonGroup,
  List,
  ListItem,
  Modal,
  Notice,
  SelectField,
  Skeleton,
  TextField,
  useSnackbar,
} from '../../ui'
import { LoadError } from '../org/LoadError'
import { useLoad } from '../org/useLoad'

type Sort = 'name' | 'size' | 'activity'

const sorters: Record<Sort, (a: AdminOrganization, b: AdminOrganization) => number> = {
  name: (a, b) => a.name.localeCompare(b.name, 'de'),
  size: (a, b) => b.active_gear - a.active_gear || b.members - a.members,
  activity: (a, b) => (b.last_check_at ?? '').localeCompare(a.last_check_at ?? ''),
}

/** All organizations with key numbers only; never their gear or inspections. */
export function AdminOrganizations({ full }: { full: boolean }) {
  const { data, failed, retry } = useLoad(listAdminOrganizations)
  const [sort, setSort] = useState<Sort>('activity')
  const [filter, setFilter] = useState('')
  const [owner, setOwner] = useState<AdminOrganization | null>(null)
  const [removing, setRemoving] = useState<AdminOrganization | null>(null)

  const needle = filter.trim().toLocaleLowerCase('de')
  const list = data
    ?.filter((o) => !needle || o.name.toLocaleLowerCase('de').includes(needle))
    .sort(sorters[sort])

  return (
    <>
      <div className="admin-toolbar">
        <TextField label="Organisation suchen" icon="search" type="search" value={filter} onChange={setFilter} />
        <ButtonGroup
          label="Sortierung"
          options={[
            { value: 'activity', label: 'Aktivität' },
            { value: 'size', label: 'Größe' },
            { value: 'name', label: 'Name' },
          ]}
          value={sort}
          onChange={setSort}
        />
      </div>
      {failed && <LoadError onRetry={retry}>Die Organisationen konnten nicht geladen werden.</LoadError>}
      {list === undefined ? (
        !failed && <Skeleton lines={5} />
      ) : list.length === 0 ? (
        <p className="admin-none">Keine Organisationen.</p>
      ) : (
        <List>
          {list.map((o) => (
            <ListItem
              key={o.id}
              title={
                <>
                  {o.name}
                  {o.owner_names.length === 0 && (
                    <span className="admin-badges">
                      <Badge variant="warning" icon="warning">
                        Ohne Inhaber
                      </Badge>
                    </span>
                  )}
                </>
              }
              detail={[
                o.owner_names.length ? `Inhaber: ${o.owner_names.join(', ')}` : null,
                `${o.members} Mitglieder`,
                `${o.active_gear} Material`,
                o.overdue ? `${o.overdue} überfällig` : null,
                o.last_check_at ? `letzte Prüfung ${formatDate(o.last_check_at)}` : 'noch keine Prüfung',
              ]
                .filter(Boolean)
                .join(' · ')}
              actions={
                full ? (
                  <span className="admin-actions">
                    <Button variant="text" size="sm" onClick={() => setOwner(o)}>
                      Inhaber
                    </Button>
                    <Button variant="text" size="sm" onClick={() => setRemoving(o)}>
                      Löschen
                    </Button>
                  </span>
                ) : undefined
              }
            />
          ))}
        </List>
      )}
      {owner && (
        <OwnerDialog
          organization={owner}
          onClose={(changed) => {
            setOwner(null)
            if (changed) retry()
          }}
        />
      )}
      {removing && (
        <DeleteDialog
          organization={removing}
          onClose={(changed) => {
            setRemoving(null)
            if (changed) retry()
          }}
        />
      )}
    </>
  )
}

interface DialogProps {
  organization: AdminOrganization
  onClose: (changed: boolean) => void
}

function OwnerDialog({ organization, onClose }: DialogProps) {
  const snackbar = useSnackbar()
  const [query, setQuery] = useState('')
  const [users, setUsers] = useState<AdminUser[]>([])
  const [userId, setUserId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      listAdminUsers(query.trim())
        .then((list) => !cancelled && setUsers(list.filter((u) => !u.disabled_at)))
        .catch(() => !cancelled && setError('Die Nutzer konnten nicht geladen werden.'))
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query])

  async function save() {
    if (userId === null) return
    setBusy(true)
    setError(null)
    try {
      await setOrganizationOwner(organization.id, userId)
      snackbar.show(`Inhaber von „${organization.name}“ gesetzt.`)
      onClose(true)
    } catch (err) {
      setError(explainAdminError(err, 'Der Inhaber konnte nicht gesetzt werden.'))
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title={`Inhaber für „${organization.name}“`}
      onClose={() => onClose(false)}
      footer={
        <>
          <Button variant="text" onClick={() => onClose(false)} disabled={busy}>
            Abbrechen
          </Button>
          <Button onClick={() => void save()} busy={busy} disabled={userId === null}>
            Als Inhaber setzen
          </Button>
        </>
      }
    >
      <div className="admin-detail">
        <p>
          Die gewählte Person wird Inhaber der Organisation, auch wenn sie noch kein Mitglied ist.
        </p>
        <TextField label="Nutzer suchen" icon="search" type="search" value={query} onChange={setQuery} />
        <SelectField
          label="Nutzer"
          placeholder="Bitte wählen"
          options={users.map((u) => ({ value: u.id, label: `${u.name} (${u.email})` }))}
          value={userId}
          onChange={setUserId}
        />
        {error && <Notice variant="error">{error}</Notice>}
      </div>
    </Modal>
  )
}

function DeleteDialog({ organization, onClose }: DialogProps) {
  const snackbar = useSnackbar()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const matches = name.trim() === organization.name

  async function remove() {
    setBusy(true)
    setError(null)
    try {
      await deleteAdminOrganization(organization.id, name.trim())
      snackbar.show(`„${organization.name}“ wurde gelöscht.`)
      onClose(true)
    } catch (err) {
      setError(explainAdminError(err, 'Die Organisation konnte nicht gelöscht werden.'))
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title="Organisation löschen?"
      onClose={() => onClose(false)}
      footer={
        <>
          <Button variant="text" onClick={() => onClose(false)} disabled={busy}>
            Abbrechen
          </Button>
          <Button onClick={() => void remove()} busy={busy} disabled={!matches} icon="delete">
            Endgültig löschen
          </Button>
        </>
      }
    >
      <div className="admin-detail">
        <Notice variant="warning">
          „{organization.name}“ wird mit {organization.active_gear} Material, allen Prüfungen und{' '}
          {organization.members} Mitgliedschaften gelöscht. Das lässt sich nicht rückgängig machen.
        </Notice>
        <TextField
          label="Zur Bestätigung den Namen eintippen"
          hint={organization.name}
          value={name}
          onChange={setName}
          autoComplete="off"
        />
        {error && <Notice variant="error">{error}</Notice>}
      </div>
    </Modal>
  )
}
