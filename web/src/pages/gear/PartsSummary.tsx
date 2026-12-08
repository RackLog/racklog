import { formatDate } from '../../format'
import type { Check, MaterialType } from '../../types'
import { Icon } from '../../ui'
import { GearLine } from './bits'
import './partsSummary.css'

interface PartRow {
  name: string
  /** Named only by the history: renamed or removed from the type's list. */
  unlisted: boolean
  count: number
  /** Date of the newest repair that replaced it. */
  last?: string
}

/**
 * The type's spare parts in their order, then names only the history knows,
 * each with how often and when last a repair replaced it.
 */
function partRows(type: MaterialType | undefined, checks: Check[]): PartRow[] {
  const rows = new Map<string, PartRow>()
  for (const part of type?.parts ?? []) {
    if (!rows.has(part.name)) rows.set(part.name, { name: part.name, unlisted: false, count: 0 })
  }
  // Without the type's list (still loading, or an old stored copy) nothing counts as removed.
  const listKnown = type?.parts !== undefined
  for (const check of checks) {
    if (!check.repair) continue
    for (const name of new Set(check.parts ?? [])) {
      let row = rows.get(name)
      if (!row) {
        row = { name, unlisted: listKnown, count: 0 }
        rows.set(name, row)
      }
      row.count++
      if (!row.last || check.date > row.last) row.last = check.date
    }
  }
  return [...rows.values()]
}

/**
 * The spare parts of a piece of gear: per part when it was last replaced and
 * how often, and the number of repairs. Nothing when neither the type nor
 * the history names a part.
 */
export function PartsSummary({ type, checks }: { type: MaterialType | undefined; checks: Check[] }) {
  const rows = partRows(type, checks)
  if (rows.length === 0) return null
  const repairs = checks.filter((c) => c.repair).length
  return (
    <section className="gear-section" aria-labelledby="gear-parts-title">
      <h2 id="gear-parts-title" className="gear-section-title">
        Ersatzteile
        <span className="gear-section-count">
          {repairs === 0 ? 'Noch keine Instandsetzung' : `${repairs} ${repairs === 1 ? 'Instandsetzung' : 'Instandsetzungen'}`}
        </span>
      </h2>
      <ul className="gear-lines parts-summary" aria-label="Ersatzteile">
        {rows.map((row) => (
          <GearLine
            key={row.name}
            mark={
              <Icon
                name="build"
                size={20}
                filled={row.count > 0}
                className="gear-mark gear-ink-neutral"
              />
            }
            title={
              <>
                {row.name}
                {row.unlisted && <span className="gear-flag">nicht mehr in der Liste</span>}
              </>
            }
            sub={
              row.last ? (
                <>
                  zuletzt getauscht am <time dateTime={row.last}>{formatDate(row.last)}</time>, {row.count}-mal
                </>
              ) : (
                'noch nie getauscht'
              )
            }
          />
        ))}
      </ul>
    </section>
  )
}
