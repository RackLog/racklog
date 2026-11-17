import { useEffect, useId, useMemo, useState, type FormEvent } from 'react'
import {
  createMaterialType,
  deleteMaterialType,
  listCatalog,
  listMaterialTypes,
  updateMaterialType,
} from '../api'
import { categoryLabel, gearMaterialLabel } from '../format'
import { useSession } from '../session'
import type {
  CatalogEntry,
  GearCategory,
  GearMaterial,
  MaterialType,
  MaterialTypeInput,
} from '../types'
import {
  Button,
  Card,
  ConfirmDialog,
  List,
  ListItem,
  Modal,
  Notice,
  SelectField,
  TextField,
  type SelectOption,
} from '../ui'

/** What a type is created from: nothing, or the data of a catalog entry. */
function fromCatalog(entry: CatalogEntry): MaterialTypeInput {
  return {
    name: `${entry.manufacturer} ${entry.model}`.slice(0, 100),
    check_interval_days: entry.check_interval_months
      ? Math.round((entry.check_interval_months * 365) / 12)
      : undefined,
    manufacturer: entry.manufacturer,
    model: entry.model,
    part_number: entry.part_number,
    category: entry.category,
    standards: entry.standards.join(', '),
    material: entry.material,
    lifespan_years: entry.lifespan_years ?? undefined,
    weight_g: entry.weight_g ?? undefined,
    strength_kn: entry.strength_kn ?? undefined,
    max_load_kg: entry.max_load_kg ?? undefined,
    manual_url: entry.manual_url,
    product_url: entry.product_url,
    catalog_key: entry.key,
  }
}

/** The secondary line of a type in the list. */
function describeType(type: MaterialType): string {
  const parts: string[] = []
  if (type.category) parts.push(categoryLabel[type.category])
  if (type.part_number) parts.push(type.part_number)
  parts.push(
    type.check_interval_days ? `Prüfung alle ${type.check_interval_days} Tage` : 'kein Prüfintervall',
  )
  if (type.lifespan_years) parts.push(`max. ${type.lifespan_years} Jahre`)
  return parts.join(' · ')
}

/**
 * Lists the material types of the current organization and lets the user add
 * them by hand or from the public catalog, edit and delete them. Give it the organization as `key` so it reloads when
 * the organization changes.
 */
export function MaterialTypes() {
  const canEdit = useSession().can('admin')
  const [types, setTypes] = useState<MaterialType[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [version, setVersion] = useState(0)

  // 'new' opens the form empty, a type opens it for editing.
  const [editing, setEditing] = useState<MaterialType | 'new' | null>(null)
  // The catalog data a new type starts with, if it was picked from there.
  const [preset, setPreset] = useState<MaterialTypeInput | null>(null)
  const [picking, setPicking] = useState(false)
  const [deleting, setDeleting] = useState<MaterialType | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    listMaterialTypes()
      .then((list) => {
        if (cancelled) return
        setTypes(list)
        setLoadFailed(false)
      })
      .catch(() => !cancelled && setLoadFailed(true))
    return () => {
      cancelled = true
    }
  }, [version])

  const reload = () => setVersion((v) => v + 1)

  function askDelete(type: MaterialType) {
    setDeleteError(null)
    setDeleting(type)
  }

  async function confirmDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await deleteMaterialType(deleting.id)
      setDeleting(null)
      reload()
    } catch {
      setDeleteError(
        'Der Materialtyp konnte nicht gelöscht werden. Vermutlich wird er noch von Material verwendet.',
      )
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <Card
      title="Materialtypen"
      actions={
        canEdit && (
          <>
            <Button size="sm" onClick={() => setPicking(true)}>
              Aus Katalog
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setPreset(null)
                setEditing('new')
              }}
            >
              Eigener Typ
            </Button>
          </>
        )
      }
    >
      {loadFailed && <Notice variant="error">Die Materialtypen konnten nicht geladen werden.</Notice>}
      {types === null && !loadFailed && <p className="muted">Lädt …</p>}
      {types?.length === 0 && (
        <p className="muted">In dieser Organisation gibt es noch keine Materialtypen.</p>
      )}

      {types && types.length > 0 && (
        <List>
          {types.map((type) => (
            <ListItem
              key={type.id}
              title={type.name}
              detail={describeType(type)}
              actions={
                canEdit && <>
                  <Button variant="ghost" size="sm" onClick={() => setEditing(type)}>
                    Bearbeiten
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => askDelete(type)}>
                    Löschen
                  </Button>
                </>
              }
            />
          ))}
        </List>
      )}

      {picking && (
        <CatalogPicker
          onClose={() => setPicking(false)}
          onPick={(entry) => {
            setPicking(false)
            setPreset(fromCatalog(entry))
            setEditing('new')
          }}
        />
      )}

      {editing && (
        <TypeForm
          type={editing === 'new' ? null : editing}
          preset={editing === 'new' ? preset : null}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            reload()
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Materialtyp löschen"
        confirmLabel="Löschen"
        danger
        busy={deleteBusy}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={() => setDeleting(null)}
      >
        „{deleting?.name}“ wird endgültig gelöscht.
      </ConfirmDialog>
    </Card>
  )
}

const ALL = 'all'

interface CatalogPickerProps {
  onClose: () => void
  onPick: (entry: CatalogEntry) => void
}

/** Searches the public catalog and hands back the chosen product. */
function CatalogPicker({ onClose, onPick }: CatalogPickerProps) {
  const [entries, setEntries] = useState<CatalogEntry[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [manufacturer, setManufacturer] = useState(ALL)
  const [category, setCategory] = useState<GearCategory | typeof ALL>(ALL)

  useEffect(() => {
    let cancelled = false
    listCatalog()
      .then((list) => !cancelled && setEntries(list))
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [])

  const manufacturers = useMemo<SelectOption<string>[]>(() => {
    const names = [...new Set((entries ?? []).map((e) => e.manufacturer))]
    return [{ value: ALL, label: 'Alle Hersteller' }, ...names.map((n) => ({ value: n, label: n }))]
  }, [entries])

  const categories = useMemo<SelectOption<GearCategory | typeof ALL>[]>(() => {
    const used = new Set((entries ?? []).map((e) => e.category))
    const options = (Object.keys(categoryLabel) as GearCategory[])
      .filter((c) => used.has(c))
      .map((c) => ({ value: c, label: categoryLabel[c] }))
    return [{ value: ALL, label: 'Alle Kategorien' }, ...options]
  }, [entries])

  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return (entries ?? []).filter((e) => {
      if (manufacturer !== ALL && e.manufacturer !== manufacturer) return false
      if (category !== ALL && e.category !== category) return false
      const text = `${e.manufacturer} ${e.model} ${e.part_number}`.toLowerCase()
      return words.every((w) => text.includes(w))
    })
  }, [entries, query, manufacturer, category])

  const shown = matches.slice(0, 50)

  return (
    <Modal
      open
      title="Typ aus Katalog übernehmen"
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Abbrechen
        </Button>
      }
    >
      <div className="stack">
        <TextField
          label="Suche"
          type="search"
          placeholder="Hersteller, Modell oder Artikelnummer"
          value={query}
          onChange={setQuery}
        />
        <SelectField
          label="Hersteller"
          options={manufacturers}
          value={manufacturer}
          onChange={setManufacturer}
        />
        <SelectField label="Kategorie" options={categories} value={category} onChange={setCategory} />

        {failed && <Notice variant="error">Der Katalog konnte nicht geladen werden.</Notice>}
        {entries === null && !failed && <p className="muted">Lädt …</p>}
        {entries && matches.length === 0 && (
          <p className="muted">Kein Produkt gefunden. Lege stattdessen einen eigenen Typ an.</p>
        )}

        {shown.length > 0 && (
          <List>
            {shown.map((entry) => (
              <ListItem
                key={entry.key}
                title={`${entry.manufacturer} ${entry.model}`}
                detail={[categoryLabel[entry.category], entry.part_number, entry.standards.join(', ')]
                  .filter(Boolean)
                  .join(' · ')}
                actions={
                  <Button variant="ghost" size="sm" onClick={() => onPick(entry)}>
                    Übernehmen
                  </Button>
                }
              />
            ))}
          </List>
        )}
        {matches.length > shown.length && (
          <p className="muted">
            {matches.length - shown.length} weitere Treffer. Grenze die Suche ein.
          </p>
        )}
      </div>
    </Modal>
  )
}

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

/** A number field's text as a number, or undefined when empty. */
const optionalNumber = (text: string): number | undefined =>
  text.trim() === '' ? undefined : Number(text.replace(',', '.'))

interface TypeFormProps {
  /** The type to edit, or null to create a new one. */
  type: MaterialType | null
  /** Catalog data a new type starts with. */
  preset: MaterialTypeInput | null
  onClose: () => void
  onSaved: () => void
}

function TypeForm({ type, preset, onClose, onSaved }: TypeFormProps) {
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
      onSaved()
    } catch {
      setError('Der Materialtyp konnte nicht gespeichert werden. Gibt es den Namen schon?')
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title={type ? 'Materialtyp bearbeiten' : 'Neuer Materialtyp'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} busy={busy}>
            Speichern
          </Button>
        </>
      }
    >
      <form id={formId} className="stack" onSubmit={submit}>
        {start?.catalog_key && (
          <Notice variant="info">
            Die Produktdaten stammen aus dem Katalog. Du kannst sie für deine Organisation anpassen.
          </Notice>
        )}
        <TextField
          label="Name"
          value={name}
          onChange={setName}
          minLength={2}
          maxLength={100}
          required
        />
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

        <details open={Boolean(start?.manufacturer || start?.category)}>
          <summary>Produktdaten</summary>
          <div className="stack product-data">
            <TextField label="Hersteller" value={manufacturer} onChange={setManufacturer} maxLength={100} />
            <TextField label="Modell" value={model} onChange={setModel} maxLength={100} />
            <TextField label="Artikelnummer" value={partNumber} onChange={setPartNumber} maxLength={100} />
            <SelectField label="Kategorie" options={categoryOptions} value={category} onChange={setCategory} />
            <TextField
              label="Normen"
              hint="Mit Komma getrennt, z. B. EN 361, EN 358."
              value={standards}
              onChange={setStandards}
              maxLength={300}
            />
            <SelectField label="Material" options={materialOptions} value={material} onChange={setMaterial} />
            <TextField
              label="Maximale Lebensdauer in Jahren"
              hint="Ab Herstellungsdatum. Leer lassen, wenn es keine Grenze gibt."
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              step={1}
              value={lifespan}
              onChange={setLifespan}
            />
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
              label="Maximale Nutzlast in kg"
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              value={maxLoad}
              onChange={setMaxLoad}
            />
            <TextField
              label="Link zur Gebrauchsanleitung"
              type="url"
              value={manualUrl}
              onChange={setManualUrl}
              maxLength={500}
            />
            <TextField
              label="Link zur Produktseite"
              type="url"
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
