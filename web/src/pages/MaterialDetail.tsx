import { useEffect, useId, useState, type FormEvent } from 'react'
import {
  addCheck,
  ApiError,
  deleteMaterial,
  getMaterial,
  removeMaterialFromGroup,
  setMaterialActive,
} from '../api'
import {
  checkResultLabel,
  formatDate,
  formatMonth,
  materialName,
  nextCheckDate,
  today,
} from '../format'
import { useMaterialTypes } from '../hooks'
import { link, navigate } from '../route'
import { useSession } from '../session'
import type { CheckResult, MaterialDetail as Material } from '../types'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  List,
  ListItem,
  Modal,
  Notice,
  SelectField,
  TextField,
} from '../ui'
import { LinkMaterial } from './LinkMaterial'
import { MaterialForm } from './MaterialForm'
import { MaterialBadges } from './Materials'

type Dialog = 'check' | 'edit' | 'link' | 'deactivate' | 'delete' | null

/** One piece of gear: master data, inspection history and all actions on it. */
export function MaterialDetail({ id }: { id: number }) {
  const canEdit = useSession().can('inspector')
  const types = useMaterialTypes()
  const [material, setMaterial] = useState<Material | null>(null)
  const [loadError, setLoadError] = useState<'missing' | 'failed' | null>(null)
  const [version, setVersion] = useState(0)

  const [dialog, setDialog] = useState<Dialog>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getMaterial(id)
      .then((m) => {
        if (cancelled) return
        setMaterial(m)
        setLoadError(null)
      })
      .catch((err) => {
        if (cancelled) return
        setLoadError(err instanceof ApiError && err.status === 404 ? 'missing' : 'failed')
      })
    return () => {
      cancelled = true
    }
  }, [id, version])

  const reload = () => setVersion((v) => v + 1)

  function open(next: Dialog) {
    setActionError(null)
    setDialog(next)
  }

  /** Runs an action from a confirm dialog and keeps the dialog open on failure. */
  async function run(action: () => Promise<void>, failure: string) {
    setBusy(true)
    setActionError(null)
    try {
      await action()
      setDialog(null)
    } catch {
      setActionError(failure)
    } finally {
      setBusy(false)
    }
  }

  const setActive = (active: boolean) =>
    run(
      async () => setMaterial(await setMaterialActive(id, active)),
      'Der Status konnte nicht geändert werden.',
    )

  const remove = () =>
    run(async () => {
      await deleteMaterial(id)
      navigate('/material')
    }, 'Das Material konnte nicht gelöscht werden.')

  /** Takes a piece of gear out of the group. Groups below two members dissolve. */
  async function unlink(materialId: number, groupId: number) {
    setBusy(true)
    setActionError(null)
    try {
      await removeMaterialFromGroup(materialId, groupId)
      reload()
    } catch {
      setActionError('Die Verknüpfung konnte nicht gelöst werden.')
    } finally {
      setBusy(false)
    }
  }

  const back = (
    <a className="back" href={link('/material')}>
      ← Material
    </a>
  )

  if (loadError && !material) {
    return (
      <>
        {back}
        <Notice variant="error">
          {loadError === 'missing'
            ? 'Dieses Material gibt es in dieser Organisation nicht.'
            : 'Das Material konnte nicht geladen werden.'}
        </Notice>
      </>
    )
  }

  if (!material) {
    return (
      <>
        {back}
        <p className="muted">Lädt …</p>
      </>
    )
  }

  const type = types?.find((t) => t.id === material.material_type_id)
  const nextCheck = nextCheckDate(material.last_check_date, type)
  const checks = material.checks ?? []
  const linked = material.linked_materials ?? []

  return (
    <>
      {back}

      <Card>
        <header className="detail-header">
          <h1>{materialName(material)}</h1>
          <MaterialBadges material={material} />
        </header>

        <dl className="facts">
          <dt>Tag-ID</dt>
          <dd>{material.uuid}</dd>
          <dt>Materialtyp</dt>
          <dd>{material.material_type_name}</dd>
          <dt>Herstellungsdatum</dt>
          <dd>{formatMonth(material.production_date)}</dd>
          <dt>Letzte Prüfung</dt>
          <dd>{formatDate(material.last_check_date)}</dd>
          {material.active && nextCheck && (
            <>
              <dt>Nächste Prüfung</dt>
              <dd>{formatDate(nextCheck.toISOString())}</dd>
            </>
          )}
          {material.info && (
            <>
              <dt>Notiz</dt>
              <dd>{material.info}</dd>
            </>
          )}
        </dl>

        {actionError && dialog === null && <Notice variant="error">{actionError}</Notice>}

        {canEdit && (
        <div className="actions">
          {material.active && <Button onClick={() => open('check')}>Prüfung erfassen</Button>}
          <Button variant="secondary" onClick={() => open('edit')}>
            Bearbeiten
          </Button>
          {material.active ? (
            <Button variant="secondary" onClick={() => open('deactivate')}>
              Deaktivieren
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => setActive(true)} busy={busy}>
              Wieder aktivieren
            </Button>
          )}
          <Button variant="ghost" onClick={() => open('delete')}>
            Löschen
          </Button>
        </div>
        )}
      </Card>

      <Card title="Prüfhistorie">
        {checks.length === 0 ? (
          <p className="muted">Für dieses Material ist noch keine Prüfung erfasst.</p>
        ) : (
          <List>
            {checks.map((check) => (
              <ListItem
                key={check.id}
                title={formatDate(check.date)}
                detail={check.checked_by_name ? `geprüft von ${check.checked_by_name}` : undefined}
                actions={
                  <Badge variant={check.result === 'Passed' ? 'success' : 'danger'}>
                    {checkResultLabel[check.result]}
                  </Badge>
                }
              />
            ))}
          </List>
        )}
      </Card>

      {((material.active && canEdit) || linked.length > 0) && (
        <Card
          title="Gehört zusammen mit"
          actions={
            material.active &&
            canEdit && (
              <Button size="sm" variant="secondary" onClick={() => open('link')}>
                Verknüpfen
              </Button>
            )
          }
        >
          {linked.length === 0 ? (
            <p className="muted">
              Dieses Material ist mit keinem anderen verknüpft. Verknüpfe Teile, die zusammen
              geprüft werden, zum Beispiel die Karabiner eines Verbindungsmittels.
            </p>
          ) : (
            <List>
              {linked.map((other) => (
                <ListItem
                  key={other.id}
                  href={link(`/material/${other.id}`)}
                  title={materialName(other)}
                  detail={other.material_type_name}
                  actions={
                    canEdit && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => unlink(other.id, other.group_id)}
                      >
                        Lösen
                      </Button>
                    )
                  }
                />
              ))}
            </List>
          )}
        </Card>
      )}

      {dialog === 'link' && (
        <LinkMaterial
          material={material}
          onClose={() => setDialog(null)}
          onLinked={() => {
            setDialog(null)
            reload()
          }}
        />
      )}

      {dialog === 'check' && (
        <CheckForm
          materialId={id}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null)
            reload()
          }}
        />
      )}

      {dialog === 'edit' && types && (
        <MaterialForm
          types={types}
          material={material}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            setMaterial(saved)
            setDialog(null)
          }}
        />
      )}

      <ConfirmDialog
        open={dialog === 'deactivate'}
        title="Material deaktivieren"
        confirmLabel="Deaktivieren"
        busy={busy}
        error={actionError}
        onConfirm={() => setActive(false)}
        onCancel={() => setDialog(null)}
      >
        „{materialName(material)}“ gilt danach als nicht mehr im Einsatz und wird aus seiner Gruppe
        entfernt. Die Prüfhistorie bleibt erhalten.
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'delete'}
        title="Material löschen"
        confirmLabel="Löschen"
        danger
        busy={busy}
        error={actionError}
        onConfirm={remove}
        onCancel={() => setDialog(null)}
      >
        „{materialName(material)}“ wird mit seiner gesamten Prüfhistorie endgültig gelöscht. Für
        ausgesondertes Material ist Deaktivieren meist die bessere Wahl.
      </ConfirmDialog>
    </>
  )
}

const resultOptions: { value: CheckResult; label: string }[] = [
  { value: 'Passed', label: checkResultLabel.Passed },
  { value: 'Discarded', label: checkResultLabel.Discarded },
]

interface CheckFormProps {
  materialId: number
  onClose: () => void
  onSaved: () => void
}

function CheckForm({ materialId, onClose, onSaved }: CheckFormProps) {
  const formId = useId()
  const [result, setResult] = useState<CheckResult>('Passed')
  const [date, setDate] = useState(today())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      // Today is left out so the server records the current time.
      await addCheck(materialId, { result, date: date === today() ? undefined : date })
      onSaved()
    } catch {
      setError('Die Prüfung konnte nicht gespeichert werden.')
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title="Prüfung erfassen"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button
            type="submit"
            form={formId}
            variant={result === 'Discarded' ? 'danger' : 'primary'}
            busy={busy}
          >
            Speichern
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit}>
        <SelectField label="Ergebnis" options={resultOptions} value={result} onChange={setResult} />
        <TextField
          label="Datum"
          type="date"
          max={today()}
          value={date}
          onChange={setDate}
          required
        />
        {result === 'Discarded' && (
          <Notice>
            Ausgesondertes Material wird deaktiviert und aus seiner Gruppe entfernt.
          </Notice>
        )}
        {error && <Notice variant="error">{error}</Notice>}
      </form>
    </Modal>
  )
}
