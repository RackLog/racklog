import { useState } from 'react'
import { explainAdminError, getSettings, saveSettings } from '../../adminApi'
import { useAccount } from '../../session'
import type { InstanceSettings, OrganizationCreation } from '../../types'
import { Button, Card, Notice, SelectField, Skeleton, Switch, TextField, useSnackbar } from '../../ui'
import { LoadError } from '../org/LoadError'
import { useLoad } from '../org/useLoad'

const CREATION: { value: OrganizationCreation; label: string }[] = [
  { value: 'everyone', label: 'Alle Nutzer' },
  { value: 'permitted', label: 'Nur Nutzer mit Erlaubnis' },
  { value: 'admins', label: 'Nur Administratoren' },
]

/** Instance-wide settings; only for admin_level 'full'. */
export function AdminSettings() {
  const { data, failed, retry } = useLoad(getSettings)
  if (failed) return <LoadError onRetry={retry}>Die Einstellungen konnten nicht geladen werden.</LoadError>
  if (!data) return <Skeleton lines={6} />
  return <SettingsForm initial={data} />
}

function SettingsForm({ initial }: { initial: InstanceSettings }) {
  const { reload } = useAccount()
  const snackbar = useSnackbar()
  const [saved, setSaved] = useState(initial)
  const [s, setS] = useState(initial)
  const [maxText, setMaxText] = useState(initial.default_max_organizations === null ? '' : String(initial.default_max_organizations))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const maxValue = maxText.trim() === '' ? null : Number(maxText)
  const maxInvalid = maxValue !== null && (!Number.isInteger(maxValue) || maxValue < 0)
  const next: InstanceSettings = { ...s, default_max_organizations: maxInvalid ? s.default_max_organizations : maxValue }
  const changed = JSON.stringify(next) !== JSON.stringify(saved)

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const result = (await saveSettings(next)) ?? next
      setSaved(result)
      setS(result)
      snackbar.show('Einstellungen gespeichert.')
      // The notice and whether there is an Impressum are part of /me.
      if (result.notice !== saved.notice || !result.imprint !== !saved.imprint) await reload()
    } catch (err) {
      setError(explainAdminError(err, 'Die Einstellungen konnten nicht gespeichert werden.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Card title="Registrierung">
        <Switch
          label="Offene Registrierung"
          hint={
            s.registration_locked_by_env
              ? 'Über ALLOW_REGISTRATION festgelegt und hier nicht änderbar.'
              : 'Aus: Neue Konten nur mit Plattform- oder Team-Einladung.'
          }
          checked={s.registration_open}
          disabled={s.registration_locked_by_env}
          onChange={(v) => setS({ ...s, registration_open: v })}
        />
      </Card>
      <Card title="Organisationen">
        <div className="admin-detail">
          <SelectField
            label="Wer darf Organisationen anlegen?"
            options={CREATION}
            value={s.organization_creation}
            onChange={(v) => setS({ ...s, organization_creation: v })}
          />
          <Switch
            label="Neue Nutzer dürfen Organisationen anlegen"
            hint="Voreinstellung für neue Konten, wenn nur Nutzer mit Erlaubnis anlegen dürfen."
            checked={s.default_can_create_organizations}
            onChange={(v) => setS({ ...s, default_can_create_organizations: v })}
          />
          <TextField
            label="Höchstens eigene Organisationen je Nutzer"
            hint="Voreinstellung für neue Konten. Leer lassen für kein Limit."
            inputMode="numeric"
            value={maxText}
            onChange={setMaxText}
            error={maxInvalid ? 'Eine ganze Zahl ab 0 oder leer.' : undefined}
          />
        </div>
      </Card>
      <Card title="Hinweis-Banner">
        <div className="admin-detail">
          <label className="admin-muted" htmlFor="admin-notice">
            Wird allen angemeldeten Nutzern oben angezeigt, z. B. vor einer Wartung. Leer lassen für keinen Hinweis.
          </label>
          <textarea
            id="admin-notice"
            className="admin-textarea"
            rows={3}
            maxLength={500}
            value={s.notice}
            onChange={(e) => setS({ ...s, notice: e.target.value })}
          />
        </div>
      </Card>
      <Card title="Impressum">
        <div className="admin-detail">
          <label className="admin-muted" htmlFor="admin-imprint">
            Für alle lesbar, auch ohne Anmeldung, unter #/impressum. Verlinkt auf der Startseite und im
            Kontomenü. Web- und E-Mail-Adressen werden zu Links. Leer lassen, wenn es kein Impressum gibt.
          </label>
          <textarea
            id="admin-imprint"
            className="admin-textarea"
            rows={8}
            maxLength={5000}
            value={s.imprint}
            onChange={(e) => setS({ ...s, imprint: e.target.value })}
          />
        </div>
      </Card>
      {error && <Notice variant="error">{error}</Notice>}
      <div className="admin-actions">
        <Button onClick={() => void save()} busy={busy} disabled={!changed || maxInvalid}>
          Speichern
        </Button>
      </div>
    </>
  )
}
