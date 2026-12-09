import { useEffect, useState, type ReactNode } from 'react'
import { ApiError } from '../../api'
import { categoryLabel, checkLabel, formatDate, gearMaterialLabel } from '../../format'
import { pendingClientId } from '../../offline/outbox'
import { onSynced } from '../../offline/sync'
import { deletePhoto, forgetPhoto, listMaterialPhotos } from '../../photos/api'
import { usePendingPhotos, type PendingPhoto } from '../../photos/pending'
import { PhotoThumb, PhotoViewer, type PhotoSource } from '../../photos/PhotoView'
import { useSession } from '../../session'
import type { Check, CheckPhoto, MaterialType } from '../../types'
import { Button, ConfirmDialog, Icon, useSnackbar } from '../../ui'
import { ExternalLink, GearLine, StateWord } from './bits'
import { joinParts } from './joinParts'
import { replacedLine } from './lifespan'
import { intervalLabel } from './status'
import { formatDateTime, splitStandards } from './util'
import './signOffs.css'

const number = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 })

/** One fact as a row of a `<dl className="gear-facts">`. */
export function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'gear-fact is-wide' : 'gear-fact'}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

/** What the manufacturer says about the product, as facts for a gear-facts list. */
export function ProductFacts({ type }: { type: MaterialType }) {
  const product = [type.manufacturer, type.model].filter(Boolean).join(' ')
  const standards = splitStandards(type.standards)
  return (
    <>
      {product && <Fact label="Produkt">{product}</Fact>}
      {type.part_number && (
        <Fact label="Art.-Nr.">
          <span className="gear-mono">{type.part_number}</span>
        </Fact>
      )}
      <Fact label="Intervall">{intervalLabel(type.check_interval_days)}</Fact>
      {Boolean(type.lifespan_years) && (
        <Fact label="Lebensdauer">
          {type.lifespan_years} Jahre ab {type.lifespan_from === 'first_use' ? 'Erstbenutzung' : 'Herstellung'}
        </Fact>
      )}
      {type.category && <Fact label="Kategorie">{categoryLabel[type.category]}</Fact>}
      {type.material && <Fact label="Material">{gearMaterialLabel[type.material]}</Fact>}
      {type.weight_g !== undefined && type.weight_g > 0 && <Fact label="Gewicht">{number.format(type.weight_g)} g</Fact>}
      {type.strength_kn !== undefined && type.strength_kn > 0 && (
        <Fact label="Bruchlast">{number.format(type.strength_kn)} kN</Fact>
      )}
      {type.max_load_kg !== undefined && type.max_load_kg > 0 && (
        <Fact label="Max. Nutzlast">{number.format(type.max_load_kg)} kg</Fact>
      )}
      {standards.length > 0 && <Fact label="Normen">{standards.join(', ')}</Fact>}
      {(type.manual_url || type.product_url) && (
        <Fact label="Links" wide>
          <span className="gear-links">
            {type.manual_url && <ExternalLink href={type.manual_url}>Anleitung</ExternalLink>}
            {type.product_url && <ExternalLink href={type.product_url}>Produktseite</ExternalLink>}
          </span>
        </Fact>
      )}
    </>
  )
}

const SHOWN_CHECKS = 6

/** The server's photos of one piece of gear, by inspection; reloaded when the history changes or photos arrive. */
function useCheckPhotos(materialId: number | undefined, checks: Check[]) {
  const [photos, setPhotos] = useState<Map<number, CheckPhoto>>(new Map())
  const [version, setVersion] = useState(0)
  useEffect(() => onSynced(() => setVersion((v) => v + 1)), [])
  const serverChecks = checks.filter((c) => !c.pending).length
  useEffect(() => {
    if (materialId === undefined) return
    let cancelled = false
    listMaterialPhotos(materialId).then(
      (list) => !cancelled && setPhotos(new Map(list.map((p) => [p.check_id, p]))),
      // Without a connection and nothing stored, the history shows no photos.
      () => undefined,
    )
    return () => {
      cancelled = true
    }
  }, [materialId, serverChecks, version])
  const removed = (checkId: number) =>
    setPhotos((current) => {
      const next = new Map(current)
      next.delete(checkId)
      return next
    })
  return { photos, removed }
}

interface Shown {
  source: PhotoSource
  label: string
  /** The server photo, which can be deleted. */
  photo?: CheckPhoto
}

/**
 * The inspection history, newest first, one row per inspection with date and
 * time, and the photo of the inspection as a preview that opens it large.
 */
export function CheckHistory({ checks }: { checks: Check[] }) {
  const { can, organization } = useSession()
  const snackbar = useSnackbar()
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<Shown | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const materialId = checks[0]?.id_material
  const { photos, removed } = useCheckPhotos(materialId, checks)
  const waiting = usePendingPhotos().filter(
    (p) => p.organization_id === organization.id && p.material_id === materialId,
  )
  const shown = all ? checks : checks.slice(0, SHOWN_CHECKS)

  // Photos still on this device: with their waiting inspection, or on their
  // own once the inspection is on the server and only the photo is missing.
  const byClientId = new Map(waiting.map((p) => [p.client_id, p]))
  const pendingIds = new Set(checks.map(pendingClientId).filter(Boolean))
  const loose = waiting.filter((p) => !pendingIds.has(p.client_id))

  const localSource = (p: PendingPhoto): PhotoSource => ({ data: p.data, type: p.type })

  async function remove(photo: CheckPhoto) {
    setDeleting(true)
    try {
      await deletePhoto(photo.id)
      forgetPhoto(photo.id)
      removed(photo.check_id)
      setOpen(null)
      snackbar.show('Foto gelöscht')
    } catch (err) {
      snackbar.show(err instanceof ApiError && err.status === 404 ? 'Foto war schon gelöscht' : 'Foto nicht gelöscht')
    } finally {
      setDeleting(false)
      setConfirming(false)
    }
  }

  if (checks.length === 0) return <p className="gear-empty-line">Noch keine Prüfung</p>
  return (
    <>
      {loose.length > 0 && (
        <div className="photo-pick" role="status">
          <span className="gear-flag">
            {loose.length === 1 ? 'Foto noch nicht übertragen' : `${loose.length} Fotos noch nicht übertragen`}
          </span>
          {loose.map((p) => (
            <PhotoThumb
              key={p.client_id}
              source={localSource(p)}
              label={p.error ? `Foto nicht übertragen: ${p.error}` : 'Foto, noch nicht übertragen'}
              onOpen={() => setOpen({ source: localSource(p), label: 'Foto, noch nicht übertragen' })}
            />
          ))}
        </div>
      )}
      <ul className="gear-lines" aria-label="Prüfungen, neueste zuerst">
        {shown.map((check, index) => {
          const passed = check.result === 'Passed'
          const when = formatDateTime(check.date)
          const label = `Foto der Prüfung vom ${when}`
          const clientId = pendingClientId(check)
          const local = clientId ? byClientId.get(clientId) : undefined
          const photo = check.pending ? undefined : photos.get(check.id)
          const source: PhotoSource | null = photo ? { id: photo.id } : local ? localSource(local) : null
          return (
            <GearLine
              key={check.id}
              mark={
                <Icon
                  name={check.repair ? 'build' : passed ? 'check-circle' : 'cancel'}
                  size={20}
                  filled
                  className={`gear-mark gear-ink-${passed ? 'success' : 'error'}`}
                />
              }
              title={
                <>
                  <StateWord tone={passed ? 'success' : 'error'}>{checkLabel(check)}</StateWord>
                  {index === 0 && <span className="gear-flag">Letzte</span>}
                  {check.pending && <span className="gear-flag">Noch nicht übertragen</span>}
                </>
              }
              sub={joinParts(
                <time key="t" dateTime={check.date}>
                  {when}
                </time>,
                check.checked_by_name || 'Prüfer unbekannt',
                check.sign_off && (
                  <span key="s" className="signoff-mark">
                    <Icon name="verified" size={14} filled className="gear-ink-success" />
                    Abgenommen von {check.sign_off.signer_name} am {formatDate(check.sign_off.signed_at)}
                  </span>
                ),
              )}
              note={[replacedLine(check), check.note]
                .filter(Boolean)
                .join('\n')}
              action={
                source && (
                  <PhotoThumb source={source} label={label} onOpen={() => setOpen({ source, label, photo })} />
                )
              }
            />
          )
        })}
      </ul>
      {checks.length > SHOWN_CHECKS && (
        <Button variant="text" size="sm" icon={all ? 'expand-less' : 'expand-more'} onClick={() => setAll(!all)}>
          {all ? 'Weniger' : `Alle ${checks.length}`}
        </Button>
      )}
      {open && (
        <PhotoViewer
          source={open.source}
          label={open.label}
          onClose={() => setOpen(null)}
          onDelete={open.photo && can('inspector') ? () => setConfirming(true) : undefined}
        />
      )}
      {open?.photo && (
        <ConfirmDialog
          open={confirming}
          title="Foto löschen?"
          confirmLabel="Löschen"
          danger
          busy={deleting}
          onConfirm={() => open.photo && void remove(open.photo)}
          onCancel={() => setConfirming(false)}
        >
          Die Prüfung bleibt erhalten, nur das Foto wird entfernt.
        </ConfirmDialog>
      )}
    </>
  )
}
