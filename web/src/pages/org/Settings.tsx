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
  Avatar,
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
  const { organization, can } = useSession()

  return (
    <>
      <PageHeader title="Einstellungen" subtitle={organization.name} />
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
    <Card title="Name und Farbe" subtitle="So erscheint die Organisation für alle Mitglieder.">
      <form className="stack" onSubmit={submit}>
        <TextField
          label="Name der Organisation"
          value={name}
          onChange={setName}
          minLength={2}
          maxLength={100}
          required
          autoComplete="organization"
        />
        <div className="stack">
          <div>
            <h3 className="md-title-small">Farbe</h3>
            <p className="muted md-body-medium">
              Die ganze App färbt sich in dieser Organisation danach ein. So sieht jeder sofort, wo
              er gerade ist.
            </p>
          </div>
          <ColorPicker label="Farbe der Organisation" value={color} onChange={setColor} />
          <div className="settings-preview" aria-live="polite">
            <Avatar name={name.trim() || organization.name} color={color} shape="square" size="lg" decorative />
            <span className="settings-preview-chip">
              <Icon name="palette" size={18} />
              {color ? color : 'Standard'}
            </span>
            <span className="settings-preview-text">
              {color === organization.color
                ? 'Das ist die gespeicherte Farbe.'
                : 'Vorschau: Speichere, damit alle Mitglieder die neue Farbe sehen.'}
            </span>
          </div>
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
    <section className="danger-zone" aria-labelledby="danger-title">
      <h2 id="danger-title">
        <Icon name="lock" />
        Organisation löschen
      </h2>
      <p className="muted">
        Das können nur Inhaber.
        {data === undefined && !failed && ' '}
        {owners.length > 0 &&
          ` ${owners.length === 1 ? 'Inhaber ist' : 'Inhaber sind'} ${owners.map((o) => o.name).join(', ')}.`}
      </p>
      {data === undefined && !failed && <Skeleton width={200} />}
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
    <section className="danger-zone" aria-labelledby="danger-title">
      <h2 id="danger-title">
        <Icon name="warning" />
        Organisation löschen
      </h2>
      <p>Damit wird „{organization.name}“ mit allem, was dazugehört, endgültig gelöscht:</p>
      <ul className="danger-list">
        <li>{gear === null || gear === 0 ? 'alles Material' : `${plural(gear, 'Teil', 'Teile')} Material`} mit allen Prüfungen und Gruppen,</li>
        <li>alle Materialtypen und offenen Einladungen,</li>
        <li>
          die Mitgliedschaft {stats ? `aller ${stats.members} Mitglieder` : 'aller Mitglieder'}. Ihre
          Konten bleiben bestehen.
        </li>
      </ul>
      <p>
        <strong>Das lässt sich nicht rückgängig machen.</strong> Lade dir vorher in der Auswertung
        einen Bericht herunter, wenn du die Prüfungen aufbewahren musst.
      </p>
      <div className="actions">
        <Button variant="error" icon="delete" onClick={() => setOpen(true)}>
          Organisation löschen
        </Button>
      </div>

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
          <p>
            Alles Material, alle Prüfungen und alle Mitgliedschaften von „{organization.name}“
            werden gelöscht. Das lässt sich nicht rückgängig machen.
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
