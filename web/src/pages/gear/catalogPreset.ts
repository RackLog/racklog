import type { CatalogEntry, MaterialTypeInput } from '../../types'

/** What a type is created from: nothing, or the data of a catalog entry. */
export function fromCatalog(entry: CatalogEntry): MaterialTypeInput {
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
    // The catalog's lifespans count from the date of manufacture.
    lifespan_from: 'production',
    weight_g: entry.weight_g ?? undefined,
    strength_kn: entry.strength_kn ?? undefined,
    max_load_kg: entry.max_load_kg ?? undefined,
    manual_url: entry.manual_url,
    product_url: entry.product_url,
    catalog_key: entry.key,
  }
}
