import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError, createCollection, getOrganization, listCollections, listMaterialTypes } from '../../api'
import { link, navigate, orgPath } from '../../route'
import { useSession } from '../../session'
import type { Collection, MaterialType } from '../../types'
import { Button, Chip, Icon, LoadingIndicator, Notice, Progress, TextField } from '../../ui'
import { NewTypeFlow } from '../gear/NewTypeFlow'
import { MaterialForm } from '../MaterialForm'
import { collectionsSkipped, openStep, skipCollections, type StartStep } from './progress'
import './start.css'

interface StartData {
  /** null when the server has no collections yet (older version). */
  collections: Collection[] | null
  types: MaterialType[]
  materials: number
}

async function loadStart(): Promise<StartData> {
  const [collections, types, detail] = await Promise.all([
    listCollections().catch(() => null),
    listMaterialTypes(),
    getOrganization(),
  ])
  return { collections, types, materials: detail.stats.active + detail.stats.inactive }
}

/** Step 1 (the organization) is done before the flow starts. */
const steps: { key: StartStep | 'organisation'; label: string }[] = [
  { key: 'organisation', label: 'Organisation' },
  { key: 'sammlungen', label: 'Sammlungen' },
  { key: 'typen', label: 'Typen' },
  { key: 'material', label: 'Material' },
  { key: 'fertig', label: 'Fertig' },
]

const examples = ['Kletterwald', 'Baumpflege', 'Jugendgruppe', 'Verleih']

/**
 * The guided first-time setup at #/o/:org/start: collections, then types,
 * then the first gear, one step per screen. It starts at the first open step
 * and can be left at any time ("Später").
 */
export function StartFlow() {
  const { organization, can, path } = useSession()
  const [data, setData] = useState<StartData | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [step, setStep] = useState<StartStep | null>(null)

  useEffect(() => {
    let cancelled = false
    loadStart().then(
      (loaded) => {
        if (cancelled) return
        const open = openStep({
          collections: loaded.collections?.length ?? null,
          types: loaded.types.length,
          materials: loaded.materials,
          skipped: collectionsSkipped(organization.id),
        })
        // Nothing left to set up: the flow has nothing to say.
        if (open === 'fertig') {
          navigate(orgPath(organization.id, '/uebersicht'), { replace: true })
          return
        }
        setData(loaded)
        setStep(open)
      },
      () => !cancelled && setFailed(true),
    )
    return () => {
      cancelled = true
    }
  }, [organization.id, attempt])

  const later = () => navigate(path('/uebersicht'))

  if (failed) {
    return (
      <StartFrame index={1} onLater={later}>
        <Notice variant="error">Die Einrichtung konnte nicht geladen werden.</Notice>
        <div className="start-actions">
          <Button
            icon="refresh"
            onClick={() => {
              setFailed(false)
              setAttempt((n) => n + 1)
            }}
          >
            Erneut versuchen
          </Button>
        </div>
      </StartFrame>
    )
  }

  if (!data || !step) {
    return (
      <div className="page-loading">
        <LoadingIndicator label="Einrichtung wird geladen" />
      </div>
    )
  }

  const index = steps.findIndex((s) => s.key === step)
  const needsAdmin = (step === 'sammlungen' || step === 'typen') && !can('admin')
  const needsInspector = step === 'material' && !can('inspector')

  if (needsAdmin || needsInspector) {
    return (
      <StartFrame index={index} onLater={later}>
        <h1 className="start-title">Noch nicht eingerichtet</h1>
        <p className="start-text">
          {organization.name} wird gerade eingerichtet. Sammlungen, Materialtypen und Material legt
          ein Administrator der Organisation an.
        </p>
        <div className="start-actions">
          <Button onClick={later} trailingIcon="arrow-forward">
            Zur Übersicht
          </Button>
        </div>
      </StartFrame>
    )
  }

  return (
    <StartFrame index={index} onLater={later}>
      {step === 'sammlungen' && (
        <CollectionsStep
          collections={data.collections ?? []}
          onAdded={(c) => setData({ ...data, collections: [...(data.collections ?? []), c] })}
          onNext={() => setStep('typen')}
          onSkip={() => {
            skipCollections(organization.id)
            setStep('typen')
          }}
        />
      )}
      {step === 'typen' && (
        <TypesStep
          types={data.types}
          onAdded={(t) => setData({ ...data, types: [...data.types.filter((x) => x.id !== t.id), t] })}
          onBack={() => setStep('sammlungen')}
          onNext={() => setStep('material')}
        />
      )}
      {step === 'material' && (
        <MaterialStep
          types={data.types}
          collection={data.collections?.[0] ?? null}
          onBack={() => setStep('typen')}
          onSaved={() => {
            setData({ ...data, materials: data.materials + 1 })
            setStep('fertig')
          }}
        />
      )}
      {step === 'fertig' && <DoneStep />}
    </StartFrame>
  )
}

interface StartFrameProps {
  index: number
  onLater: () => void
  children: ReactNode
}

/** One screen of the flow: progress on top, "Später" always at hand. */
function StartFrame({ index, onLater, children }: StartFrameProps) {
  const done = index >= steps.length - 1
  return (
    <div className="start-flow">
      <header className="start-head">
        <p className="start-count">
          Schritt {index + 1} von {steps.length} · {steps[index]?.label}
        </p>
        {!done && (
          <Button variant="text" size="sm" onClick={onLater}>
            Später
          </Button>
        )}
      </header>
      <Progress value={(index + 1) / steps.length} label="Fortschritt der Einrichtung" />
      <ol className="start-steps" aria-label="Schritte">
        {steps.map((s, i) => (
          <li
            key={s.key}
            className={i < index ? 'is-done' : i === index ? 'is-current' : undefined}
            aria-current={i === index ? 'step' : undefined}
          >
            {s.label}
          </li>
        ))}
      </ol>
      <section className="start-body">{children}</section>
    </div>
  )
}

interface CollectionsStepProps {
  collections: Collection[]
  onAdded: (collection: Collection) => void
  onNext: () => void
  onSkip: () => void
}

function CollectionsStep({ collections, onAdded, onNext, onSkip }: CollectionsStepProps) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const example = examples[collections.length % examples.length]

  async function add(event: FormEvent) {
    event.preventDefault()
    const trimmed = name.trim()
    if (trimmed.length === 0) return
    setBusy(true)
    setError(null)
    try {
      onAdded(await createCollection({ name: trimmed }))
      setName('')
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 409
          ? 'Eine Sammlung mit diesem Namen gibt es schon.'
          : 'Die Sammlung konnte nicht angelegt werden.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1 className="start-title">In welche Bereiche teilt sich euer Material?</h1>
      <p className="start-text">
        Sammlungen trennen das Material nach Bereichen, etwa Kletterwald und Baumpflege. Gib die
        Namen nacheinander ein.
      </p>
      {collections.length > 0 && (
        <ul className="start-chips" aria-label="Angelegte Sammlungen">
          {collections.map((c) => (
            <li key={c.id}>
              <Chip label={c.name} icon="check" />
            </li>
          ))}
        </ul>
      )}
      <form className="start-add" onSubmit={add}>
        <TextField
          label="Name der Sammlung"
          placeholder={`z. B. ${example}`}
          value={name}
          onChange={(value) => {
            setName(value)
            setError(null)
          }}
          maxLength={100}
          autoComplete="off"
        />
        <Button type="submit" variant="tonal" icon="add" busy={busy} disabled={name.trim().length === 0}>
          Hinzufügen
        </Button>
      </form>
      {error && <Notice variant="error">{error}</Notice>}
      <div className="start-actions">
        <Button onClick={onNext} disabled={collections.length === 0 || busy} trailingIcon="arrow-forward">
          Weiter
        </Button>
        <Button variant="text" onClick={onSkip} disabled={busy}>
          Wir haben nur einen Bereich
        </Button>
      </div>
    </>
  )
}

interface TypesStepProps {
  types: MaterialType[]
  onAdded: (type: MaterialType) => void
  onBack: () => void
  onNext: () => void
}

function TypesStep({ types, onAdded, onBack, onNext }: TypesStepProps) {
  const { path } = useSession()
  const [creating, setCreating] = useState<'catalog' | 'own' | null>(null)
  return (
    <>
      <h1 className="start-title">Welches Material habt ihr?</h1>
      <p className="start-text">
        Jedes Teil hat einen Materialtyp, etwa Seil, Karabiner oder Gurt. Der Typ bringt Hersteller,
        Prüffrist und Ablaufdatum mit. Lege mindestens einen an, am schnellsten aus dem Katalog.
      </p>
      {types.length > 0 && (
        <ul className="start-chips" aria-label="Angelegte Materialtypen">
          {types.map((t) => (
            <li key={t.id}>
              <Chip label={t.name} icon="check" />
            </li>
          ))}
        </ul>
      )}
      <div className="start-choices">
        <Button variant={types.length === 0 ? 'filled' : 'tonal'} icon="menu-book" onClick={() => setCreating('catalog')}>
          Aus dem Katalog
        </Button>
        <Button variant="outlined" icon="edit" onClick={() => setCreating('own')}>
          Eigener Typ
        </Button>
        {/* A Scannable export brings its types, collections and gear along. */}
        <Button variant="text" icon="upload-file" href={link(path('/import'))}>
          Aus Scannable importieren
        </Button>
      </div>
      <div className="start-actions">
        <Button onClick={onNext} disabled={types.length === 0} trailingIcon="arrow-forward">
          Weiter
        </Button>
        <Button variant="text" icon="arrow-back" onClick={onBack}>
          Zurück
        </Button>
      </div>
      {creating && (
        <NewTypeFlow
          start={creating}
          onClose={() => setCreating(null)}
          onCreated={(type) => {
            setCreating(null)
            onAdded(type)
          }}
        />
      )}
    </>
  )
}

interface MaterialStepProps {
  types: MaterialType[]
  collection: Collection | null
  onBack: () => void
  onSaved: () => void
}

function MaterialStep({ types, collection, onBack, onSaved }: MaterialStepProps) {
  const { path } = useSession()
  const [open, setOpen] = useState(false)
  // The newest type is most likely the one the first part is of.
  const type = types[types.length - 1]
  return (
    <>
      <h1 className="start-title">Das erste Teil erfassen</h1>
      <p className="start-text">
        Scanne den Tag am Material oder gib die Daten von Hand ein.
        {collection && type
          ? ` Sammlung „${collection.name}“ und Typ „${type.name}“ sind schon ausgewählt.`
          : type
            ? ` Der Typ „${type.name}“ ist schon ausgewählt.`
            : ''}
      </p>
      <div className="start-actions">
        <Button icon="qr-code-scanner" onClick={() => setOpen(true)}>
          Erstes Teil erfassen
        </Button>
        <Button variant="text" icon="upload-file" href={link(path('/import'))}>
          Viele Teile auf einmal importieren
        </Button>
        <Button variant="text" icon="arrow-back" onClick={onBack}>
          Zurück
        </Button>
      </div>
      {open && (
        <MaterialForm
          types={types}
          material={null}
          initialCollectionId={collection?.id}
          initialTypeId={type?.id}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false)
            onSaved()
          }}
        />
      )}
    </>
  )
}

function DoneStep() {
  const { can, path } = useSession()
  return (
    <>
      <span className="start-done-icon" aria-hidden="true">
        <Icon name="task-alt" size={40} />
      </span>
      <h1 className="start-title">Fertig eingerichtet</h1>
      <p className="start-text">Das erste Teil ist erfasst. Als Nächstes sinnvoll:</p>
      <div className="start-actions">
        <Button icon="add" href={link(`${path('/material')}?neu=`)}>
          Weiteres Material erfassen
        </Button>
        {can('admin') && (
          <Button variant="tonal" icon="person-add" href={link(`${path('/team')}?einladen=1`)}>
            Leute einladen
          </Button>
        )}
        <Button variant="text" href={link(path('/uebersicht'))}>
          Zur Übersicht
        </Button>
      </div>
    </>
  )
}
