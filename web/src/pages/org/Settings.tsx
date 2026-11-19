import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import {
  ApiError,
  deleteOrganization,
  getOrganization,
  listMembers,
  updateOrganization,
} from '../../api'
import { navigate } from '../../route'
import { useSession } from '../../session'
import type { Member, OrgStats } from '../../types'
import {
  applyTheme,
  Button,
  Card,
  ColorPicker,
  Icon,
  Modal,
  Notice,
  PageHeader,
  Skeleton,
  TextField,
  useSnackbar,
} from '../../ui'
import { plural } from './text'
import { useLoad } from './useLoad'
import './org.css'

/**
 * Organization settings for admins: name and theme color with a live
 * preview, and for owners the deletion of the whole organization.
 */
export function Settings() {
  const { can } = useSession()

  return (
    <>
      <PageHeader title="Einstellungen" />
      <GeneralSettings />
      {can('owner') ? <DangerZone /> : <OwnersOnly />}
    </>
  )
}

function GeneralSettings() {
  const { organization, reload } = useSession()
  const snackbar = useSnackbar()
  const [name, setName] = useState(organization.name)
  const [color, setColor] = useState(organization.color)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // The saved color, read by the cleanup below after the latest render.
  const savedColor = useRef(organization.color)
  useEffect(() => {
    savedColor.current = organization.color
  }, [organization.color])

  // Live preview: the whole app takes the chosen color right away.
  useEffect(() => {
    applyTheme(color || null)
  }, [color])

  // Leaving without saving puts the saved color back.
  useEffect(() => () => applyTheme(savedColor.current || null), [])

  const changed = name.trim() !== organization.name || color !== organization.color

  function discard() {
    setName(organization.name)
    setColor(organization.color)
    setError(null)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await updateOrganization({ name: name.trim(), color })
      savedColor.current = color
      // The shell re-themes from the reloaded organization.
      await reload()
      setName(name.trim())
      snackbar.show('Einstellungen gespeichert.')
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 403
          ? 'Dafür reicht deine Rolle nicht aus.'
          : 'Die Einstellungen konnten nicht gespeichert werden.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <form className="stack" onSubmit={submit}>
        <TextField
          label="Name"
          value={name}
          onChange={setName}
          minLength={2}
          maxLength={100}
          required
          autoComplete="organization"
        />
        <div className="settings-color">
          <span className="field-label" aria-hidden="true">
            Farbe
          </span>
          <ColorPicker label="Farbe der Organisation" value={color} onChange={setColor} />
        </div>
        {error && <Notice variant="error">{error}</Notice>}
        <div className="actions">
          <Button type="submit" busy={busy} disabled={!changed} icon="check">
            Speichern
          </Button>
          {changed && (
            <Button variant="text" onClick={discard} disabled={busy}>
              Verwerfen
            </Button>
          )}
        </div>
      </form>
    </Card>
  )
}

/** Shown to admins: only owners may delete, and who they are. */
function OwnersOnly() {
  const { data, failed } = useLoad(listMembers)
  const owners = (data ?? []).filter((m: Member) => m.role === 'owner')

  return (
    <section className="danger-row" aria-labelledby="danger-title">
      <Icon name="lock" size={20} className="danger-row-icon" />
      <span className="danger-row-text">
        <span id="danger-title">Löschen nur durch Inhaber</span>
        {data === undefined && !failed ? (
          <Skeleton width={160} />
        ) : (
          owners.length > 0 && <span className="danger-row-sub">{owners.map((o) => o.name).join(', ')}</span>
        )}
      </span>
    </section>
  )
}

const loadStats = async (): Promise<OrgStats> => (await getOrganization()).stats

function DangerZone() {
  const { organization, reload } = useSession()
  const snackbar = useSnackbar()
  const { data: stats } = useLoad(loadStats)
  const formId = useId()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [mismatch, setMismatch] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function close() {
    if (busy) return
    setOpen(false)
    setTyped('')
    setMismatch(false)
    setError(null)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (typed !== organization.name) {
      setMismatch(true)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await deleteOrganization(typed)
      navigate('/organisationen', { replace: true })
      await reload()
      snackbar.show(`„${organization.name}“ wurde gelöscht.`)
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) setMismatch(true)
      else setError('Die Organisation konnte nicht gelöscht werden. Versuche es noch einmal.')
      setBusy(false)
    }
  }

  const gear = stats ? stats.active + stats.inactive : null

  return (
    <section className="danger-row" aria-labelledby="danger-title">
      <Icon name="warning" size={20} className="danger-row-icon" />
      <span className="danger-row-text" id="danger-title">
        Organisation löschen
      </span>
      <Button variant="error" size="sm" icon="delete" onClick={() => setOpen(true)}>
        Löschen
      </Button>

      <Modal
        open={open}
        title="Organisation endgültig löschen?"
        onClose={close}
        footer={
          <>
            <Button variant="text" onClick={close} disabled={busy}>
              Abbrechen
            </Button>
            <Button
              type="submit"
              form={formId}
              variant="error"
              icon="delete"
              busy={busy}
              disabled={typed.length === 0}
            >
              Endgültig löschen
            </Button>
          </>
        }
      >
        <form id={formId} className="stack" onSubmit={submit}>
          <p>„{organization.name}“ wird endgültig gelöscht, mit</p>
          <ul className="danger-list">
            <li>
              {gear === null || gear === 0 ? 'allem Material' : `${plural(gear, 'Teil', 'Teilen')} Material`}{' '}
              samt Prüfungen und Gruppen,
            </li>
            <li>allen Materialtypen und offenen Einladungen,</li>
            <li>
              der Mitgliedschaft {stats ? `aller ${stats.members} Mitglieder` : 'aller Mitglieder'} (ihre
              Konten bleiben).
            </li>
          </ul>
          <p>
            <strong>Das lässt sich nicht rückgängig machen.</strong> Brauchst du die Prüfungen, lade
            vorher in der Auswertung den Bericht herunter.
          </p>
          <TextField
            label={`Gib zur Bestätigung „${organization.name}“ ein`}
            value={typed}
            onChange={(value) => {
              setTyped(value)
              setMismatch(false)
            }}
            error={mismatch ? 'Der Name stimmt nicht überein. Achte auf Groß- und Kleinschreibung.' : undefined}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
          {error && <Notice variant="error">{error}</Notice>}
        </form>
      </Modal>
    </section>
  )
}
