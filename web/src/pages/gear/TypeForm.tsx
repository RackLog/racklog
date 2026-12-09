import { lazy, Suspense, useId, useState, type FormEvent } from 'react'
import { createMaterialType, updateMaterialType } from '../../api'
import { categoryLabel, gearMaterialLabel } from '../../format'
import type { CatalogEntry, GearCategory, GearMaterial, LifespanFrom, MaterialType, MaterialTypeInput } from '../../types'
import {
  Button,
  Chip,
  Icon,
  Modal,
  Notice,
  SelectField,
  TextField,
  type SelectOption,
} from '../../ui'
import { fromCatalog } from './catalogPreset'
import { useDiscardGuard } from './discardGuard'
import { TypeParts } from './TypeParts'
import { partProblems, partRows, partsInput, partsSnapshot, type PartRow } from './TypePartsRows'

const CatalogPicker = lazy(() => import('./CatalogPicker').then((m) => ({ default: m.CatalogPicker })))

const categoryOptions: SelectOption<GearCategory | ''>[] = [
  { value: '', label: 'Keine Angabe' },
  ...(Object.keys(categoryLabel) as GearCategory[]).map((c) => ({
    value: c,
    label: categoryLabel[c],
  })),
]

const materialOptions: SelectOption<GearMaterial | ''>[] = [
  { value: '', label: 'Keine Angabe' },
  ...(Object.keys(gearMaterialLabel) as GearMaterial[]).map((m) => ({
    value: m,
    label: gearMaterialLabel[m],
  })),
]

const lifespanFromOptions: SelectOption<LifespanFrom>[] = [
  { value: 'production', label: 'Herstellung' },
  { value: 'first_use', label: 'Erstbenutzung' },
]

/** Common intervals as one tap; anything else is typed. */
const intervalPresets = [
  { label: 'Vierteljährlich', days: '91' },
  { label: 'Halbjährlich', days: '183' },
  { label: 'Jährlich', days: '365' },
  { label: 'Keins', days: '' },
]

/** A number field's text as a number, or undefined when empty. */
const optionalNumber = (text: string): number | undefined =>
  text.trim() === '' ? undefined : Number(text.replace(',', '.'))

export interface TypeFormProps {
  /** The type to edit, or null to create a new one. */
  type: MaterialType | null
  /** Catalog data a new type starts with. */
  preset: MaterialTypeInput | null
  onClose: () => void
  /** Back to the catalog, for a type that started there. */
  onBack?: () => void
  /** `created` is the new type when one was created. */
  onSaved: (name: string, created?: MaterialType) => void
}

/** Creates or edits a material type with its interval and product data. */
export function TypeForm({ type, preset, onClose, onBack, onSaved }: TypeFormProps) {
  const formId = useId()
  const start: MaterialTypeInput | null = type ?? preset
  const [name, setName] = useState(start?.name ?? '')
  const [days, setDays] = useState(start?.check_interval_days?.toString() ?? '')
  const [manufacturer, setManufacturer] = useState(start?.manufacturer ?? '')
  const [model, setModel] = useState(start?.model ?? '')
  const [partNumber, setPartNumber] = useState(start?.part_number ?? '')
  const [category, setCategory] = useState<GearCategory | ''>(start?.category ?? '')
  const [standards, setStandards] = useState(start?.standards ?? '')
  const [material, setMaterial] = useState<GearMaterial | ''>(start?.material ?? '')
  const [lifespan, setLifespan] = useState(start?.lifespan_years?.toString() ?? '')
  const [lifespanFrom, setLifespanFrom] = useState<LifespanFrom>(start?.lifespan_from ?? 'production')
  const [weight, setWeight] = useState(start?.weight_g?.toString() ?? '')
  const [strength, setStrength] = useState(start?.strength_kn?.toString() ?? '')
  const [maxLoad, setMaxLoad] = useState(start?.max_load_kg?.toString() ?? '')
  const [manualUrl, setManualUrl] = useState(start?.manual_url ?? '')
  const [productUrl, setProductUrl] = useState(start?.product_url ?? '')
  const [catalogKey, setCatalogKey] = useState(start?.catalog_key ?? '')
  // A catalog preset brings no parts; only a stored type has them.
  const [parts, setParts] = useState<PartRow[]>(() => partRows(type?.parts))
  const [partsAttempt, setPartsAttempt] = useState(0)
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const values = [name, days, manufacturer, model, partNumber, category, standards, material, lifespan, lifespanFrom, weight, strength, maxLoad, manualUrl, productUrl, catalogKey, partsSnapshot(parts)]
  const [initial] = useState(() => JSON.stringify(values))
  const { requestClose, attach, prompt: discardPrompt } = useDiscardGuard(!busy && JSON.stringify(values) !== initial, onClose)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (partProblems(parts).size > 0) {
      setPartsAttempt((n) => n + 1)
      return
    }
    const parted = partsInput(parts)
    const input: MaterialTypeInput = {
      name: name.trim(),
      check_interval_days: optionalNumber(days),
      manufacturer: manufacturer.trim(),
      model: model.trim(),
      part_number: partNumber.trim(),
      category,
      standards: standards.trim(),
      material,
      lifespan_years: optionalNumber(lifespan),
      lifespan_from: lifespanFrom,
      weight_g: optionalNumber(weight),
      strength_kn: optionalNumber(strength),
      max_load_kg: optionalNumber(maxLoad),
      manual_url: manualUrl.trim(),
      product_url: productUrl.trim(),
      catalog_key: catalogKey,
      // Editing always sends the whole list, so removing the last part sticks.
      parts: type || parted.length > 0 ? parted : undefined,
    }

    setBusy(true)
    setError(null)
    try {
      if (type) {
        await updateMaterialType(type.id, input)
        onSaved(input.name)
      } else {
        onSaved(input.name, await createMaterialType(input))
      }
    } catch {
      setError('Nicht gespeichert. Gibt es den Namen schon?')
      setBusy(false)
    }
  }

  /**
   * Puts a catalog product behind an existing type: its product data replaces
   * what is in the form. Name and interval are the organization's own and
   * stay; the interval is only taken over when none is set.
   */
  function linkCatalog(entry: CatalogEntry) {
    const data = fromCatalog(entry)
    setManufacturer(data.manufacturer ?? '')
    setModel(data.model ?? '')
    setPartNumber(data.part_number ?? '')
    setCategory(data.category ?? '')
    setStandards(data.standards ?? '')
    setMaterial(data.material ?? '')
    setLifespan(data.lifespan_years?.toString() ?? '')
    setLifespanFrom(data.lifespan_from ?? 'production')
    setWeight(data.weight_g?.toString() ?? '')
    setStrength(data.strength_kn?.toString() ?? '')
    setMaxLoad(data.max_load_kg?.toString() ?? '')
    setManualUrl(data.manual_url ?? '')
    setProductUrl(data.product_url ?? '')
    if (days.trim() === '') setDays(data.check_interval_days?.toString() ?? '')
    setCatalogKey(entry.key)
    setPicking(false)
  }

  return (
    <Modal
      open
      title={type ? 'Materialtyp bearbeiten' : 'Neuer Materialtyp'}
      onClose={requestClose}
      footer={
        <>
          {onBack ? (
            <Button variant="text" icon="arrow-back" onClick={onBack} disabled={busy}>
              Katalog
            </Button>
          ) : (
            <Button variant="text" onClick={requestClose} disabled={busy}>
              Abbrechen
            </Button>
          )}
          <Button type="submit" form={formId} busy={busy} icon="check">
            {type ? 'Speichern' : 'Anlegen'}
          </Button>
        </>
      }
    >
      <form id={formId} ref={attach} className="stack gear-form" onSubmit={submit}>
        <TextField label="Name" value={name} onChange={setName} minLength={2} maxLength={100} required />
        <div className="stack gear-tight">
          <div className="gear-pair">
            <TextField
              label="Intervall (Tage)"
              placeholder="leer = keins"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={days}
              onChange={setDays}
            />
            <TextField
              label="Lebensdauer (J.)"
              placeholder="leer = keine"
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              step={1}
              value={lifespan}
              onChange={setLifespan}
            />
          </div>
          <div className="gear-chips" role="group" aria-label="Häufige Intervalle">
            {intervalPresets.map((p) => (
              <Chip
                key={p.label}
                variant="filter"
                label={p.label}
                selected={days.trim() === p.days}
                onClick={() => setDays(p.days)}
              />
            ))}
          </div>
        </div>
        {lifespan.trim() !== '' && (
          <SelectField
            label="Lebensdauer ab"
            options={lifespanFromOptions}
            value={lifespanFrom}
            onChange={setLifespanFrom}
          />
        )}

        {type && (
          <div className="gear-catalog-link">
            <span className="gear-catalog-link-text">
              <Icon name={catalogKey ? 'verified' : 'category'} size={20} />
              {catalogKey
                ? `Katalogprodukt: ${[manufacturer, model].filter(Boolean).join(' ') || catalogKey}`
                : 'Kein Katalogprodukt zugeordnet'}
            </span>
            <span className="gear-catalog-link-actions">
              {catalogKey && (
                <Button variant="text" onClick={() => setCatalogKey('')} disabled={busy}>
                  Lösen
                </Button>
              )}
              <Button variant="tonal" icon="library-add" onClick={() => setPicking(true)} disabled={busy}>
                {catalogKey ? 'Wechseln' : 'Zuordnen'}
              </Button>
            </span>
          </div>
        )}

        <details className="disclosure" open={Boolean(manufacturer || category)}>
          <summary>
            <span>Produktdaten</span>
            <Icon name="expand-more" className="disclosure-chevron" />
          </summary>
          <div className="stack product-data">
            <div className="gear-pair">
              <TextField label="Hersteller" value={manufacturer} onChange={setManufacturer} maxLength={100} />
              <TextField label="Modell" value={model} onChange={setModel} maxLength={100} />
            </div>
            <div className="gear-pair">
              <TextField label="Art.-Nr." value={partNumber} onChange={setPartNumber} maxLength={100} />
              <SelectField label="Kategorie" options={categoryOptions} value={category} onChange={setCategory} />
            </div>
            <div className="gear-pair">
              <TextField
                label="Normen"
                placeholder="EN 361, EN 358"
                value={standards}
                onChange={setStandards}
                maxLength={300}
              />
              <SelectField label="Material" options={materialOptions} value={material} onChange={setMaterial} />
            </div>
            <div className="gear-triple">
              <TextField
                label="Gewicht g"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={weight}
                onChange={setWeight}
              />
              <TextField
                label="Bruchlast kN"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={strength}
                onChange={setStrength}
              />
              <TextField
                label="Nutzlast kg"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={maxLoad}
                onChange={setMaxLoad}
              />
            </div>
            <TextField
              label="Anleitung (Link)"
              type="url"
              inputMode="url"
              placeholder="https://"
              value={manualUrl}
              onChange={setManualUrl}
              maxLength={500}
            />
            <TextField
              label="Produktseite (Link)"
              type="url"
              inputMode="url"
              placeholder="https://"
              value={productUrl}
              onChange={setProductUrl}
              maxLength={500}
            />
          </div>
        </details>
        <TypeParts
          rows={parts}
          onChange={setParts}
          problems={partsAttempt > 0 ? partProblems(parts) : new Map()}
          attempt={partsAttempt}
          editing={type !== null}
          disabled={busy}
        />
        {error && <Notice variant="error">{error}</Notice>}
      </form>
      {discardPrompt}
      {picking && (
        <Suspense fallback={null}>
          <CatalogPicker initialQuery={model || name} onClose={() => setPicking(false)} onPick={linkCatalog} />
        </Suspense>
      )}
    </Modal>
  )
}
