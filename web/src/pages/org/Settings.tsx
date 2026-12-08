import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import {
  ApiError,
  deleteOrganization,
  deleteOrganizationLogo,
  getOrganization,
  getOrganizationLogo,
  listMembers,
  updateOrganization,
  uploadOrganizationLogo,
} from '../../api'
import { shrinkLogo } from '../../photos/shrink'
import { navigate } from '../../route'
import { useSession } from '../../session'
import type { Member, OrgStats } from '../../types'
import {
  applyTheme,
  Button,
  buttonClass,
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
 * preview, the logo of the PDF reports, and for owners the deletion of the
 * whole organization.
 */
export function Settings() {
  const { can } = useSession()

  return (
    <>
      <PageHeader title="Einstellungen" />
      <GeneralSettings />
      <LogoSettings />
      {can('owner') ? <DangerZone /> : <OwnersOnly />}
    </>
  )
}

/** The logo as an object URL, null when there is none. */
async function loadLogo(): Promise<string | null> {
  const logo = await getOrganizationLogo()
  return logo ? URL.createObjectURL(logo) : null
}

/**
 * The logo in the header of the PDF reports. A picked image is scaled down
 * on the device and saved at once.
 */
function LogoSettings() {
  const snackbar = useSnackbar()
  const { data: loaded, failed, retry } = useLoad(loadLogo)
  // What was saved here since; undefined until then.
  const [saved, setSaved] = useState<string | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The object URLs are not revoked: a logo is small, and few are picked.
  const url = saved !== undefined ? saved : loaded

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // The same file again is a change too.
    event.target.value = ''
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      let logo: Blob
      try {
        logo = await shrinkLogo(file)
      } catch {
        setError('Das Bild konnte nicht gelesen werden.')
        return
      }
      await uploadOrganizationLogo(logo)
      setSaved(URL.createObjectURL(logo))
      snackbar.show('Logo gespeichert.')
    } catch (err) {
      setError(
        err instanceof ApiError && (err.status === 413 || err.status === 415 || err.status === 400)
          ? 'Dieses Bild passt nicht als Logo. Versuche ein PNG oder JPEG.'
          : 'Das Logo konnte nicht gespeichert werden.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    setBusy(true)
    setError(null)
    try {
      await deleteOrganizationLogo()
      setSaved(null)
      snackbar.show('Logo entfernt.')
    } catch {
      setError('Das Logo konnte nicht entfernt werden.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="Logo" subtitle="Steht oben links auf den PDF-Berichten und Abnahmen.">
      <div className="settings-logo">
        {url === undefined && !failed ? (
          <Skeleton shape="rect" width={140} height={64} />
        ) : url ? (
          <img className="settings-logo-image" src={url} alt="Logo der Organisation" />
        ) : (
          <span className="settings-logo-empty">{failed ? 'Logo nicht geladen' : 'Kein Logo'}</span>
        )}
        <div className="actions">
          <label className={`${buttonClass('tonal', 'md')}${busy ? ' is-busy' : ''}`}>
            {busy ? <span className="btn-spinner" aria-hidden="true" /> : <Icon name="image" size={20} />}
            <span className="btn-label">{url ? 'Anderes Logo' : 'Logo wählen'}</span>
            <input className="visually-hidden" type="file" accept="image/*" onChange={pick} disabled={busy} />
          </label>
          {url && (
            <Button variant="text" icon="delete" onClick={remove} disabled={busy}>
              Entfernen
            </Button>
          )}
          {failed && saved === undefined && (
            <Button variant="text" icon="refresh" onClick={retry}>
              Erneut laden
            </Button>
          )}
        </div>
      </div>
      {error && <Notice variant="error">{error}</Notice>}
    </Card>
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
