import { useId, useState, type FormEvent } from 'react'
import { createMaterialType, updateMaterialType } from '../../api'
import { categoryLabel, gearMaterialLabel } from '../../format'
import type { GearCategory, GearMaterial, MaterialType, MaterialTypeInput } from '../../types'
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

/** Common intervals as one tap; anything else is typed. */
const intervalPresets = [
  { label: 'Vierteljährlich', days: '91' },
  { label: 'Halbjährlich', days: '183' },
  { label: 'Jährlich', days: '365' },
  { label: 'Kein Intervall', days: '' },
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
  onSaved: (name: string) => void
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
  const [weight, setWeight] = useState(start?.weight_g?.toString() ?? '')
  const [strength, setStrength] = useState(start?.strength_kn?.toString() ?? '')
  const [maxLoad, setMaxLoad] = useState(start?.max_load_kg?.toString() ?? '')
  const [manualUrl, setManualUrl] = useState(start?.manual_url ?? '')
  const [productUrl, setProductUrl] = useState(start?.product_url ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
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
      weight_g: optionalNumber(weight),
      strength_kn: optionalNumber(strength),
      max_load_kg: optionalNumber(maxLoad),
      manual_url: manualUrl.trim(),
      product_url: productUrl.trim(),
      catalog_key: start?.catalog_key ?? '',
    }

    setBusy(true)
    setError(null)
    try {
      if (type) await updateMaterialType(type.id, input)
      else await createMaterialType(input)
      onSaved(input.name)
    } catch {
      setError('Der Materialtyp konnte nicht gespeichert werden. Gibt es den Namen schon?')
      setBusy(false)
    }
  }

  const fromCatalog = Boolean(start?.catalog_key)

  return (
    <Modal
      open
      title={type ? 'Materialtyp bearbeiten' : 'Neuer Materialtyp'}
      onClose={onClose}
      footer={
        <>
          {onBack ? (
            <Button variant="text" icon="arrow-back" onClick={onBack} disabled={busy}>
              Katalog
            </Button>
          ) : (
            <Button variant="text" onClick={onClose} disabled={busy}>
              Abbrechen
            </Button>
          )}
          <Button type="submit" form={formId} busy={busy} icon="check">
            {type ? 'Speichern' : 'Anlegen'}
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit}>
        {fromCatalog && (
          <Notice variant="info">
            Die Produktdaten stammen aus dem Katalog. Prüfe sie und passe sie für deine Organisation
            an, vor allem das Prüfintervall.
          </Notice>
        )}
        <TextField
          label="Name"
          hint="So erscheint der Typ in Listen und Formularen."
          value={name}
          onChange={setName}
          minLength={2}
          maxLength={100}
          required
        />
        <div className="stack gear-tight">
          <TextField
            label="Prüfintervall in Tagen"
            hint="Leer lassen, wenn dieser Typ nicht regelmäßig geprüft wird."
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={days}
            onChange={setDays}
          />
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

        <details className="disclosure" open={Boolean(start?.manufacturer || start?.category)}>
          <summary>
            <span>Produktdaten</span>
            <Icon name="expand-more" className="disclosure-chevron" />
          </summary>
          <div className="stack product-data">
            <div className="gear-form-row">
              <TextField label="Hersteller" value={manufacturer} onChange={setManufacturer} maxLength={100} />
              <TextField label="Modell" value={model} onChange={setModel} maxLength={100} />
            </div>
            <div className="gear-form-row">
              <TextField label="Artikelnummer" value={partNumber} onChange={setPartNumber} maxLength={100} />
              <SelectField label="Kategorie" options={categoryOptions} value={category} onChange={setCategory} />
            </div>
            <TextField
              label="Normen"
              hint="Mit Komma getrennt, z. B. EN 361, EN 358."
              value={standards}
              onChange={setStandards}
              maxLength={300}
            />
            <div className="gear-form-row">
              <SelectField label="Material" options={materialOptions} value={material} onChange={setMaterial} />
              <TextField
                label="Lebensdauer in Jahren"
                hint="Ab Herstellung. Leer: keine Grenze."
                type="number"
                inputMode="numeric"
                min={1}
                max={100}
                step={1}
                value={lifespan}
                onChange={setLifespan}
              />
            </div>
            <div className="gear-form-row">
              <TextField
                label="Gewicht in g"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={weight}
                onChange={setWeight}
              />
              <TextField
                label="Bruchlast in kN"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={strength}
                onChange={setStrength}
              />
              <TextField
                label="Max. Nutzlast in kg"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={maxLoad}
                onChange={setMaxLoad}
              />
            </div>
            <TextField
              label="Link zur Gebrauchsanleitung"
              type="url"
              inputMode="url"
              placeholder="https://"
              value={manualUrl}
              onChange={setManualUrl}
              maxLength={500}
            />
            <TextField
              label="Link zur Produktseite"
              type="url"
              inputMode="url"
              placeholder="https://"
              value={productUrl}
              onChange={setProductUrl}
              maxLength={500}
            />
          </div>
        </details>
        {error && <Notice variant="error">{error}</Notice>}
      </form>
    </Modal>
  )
}
