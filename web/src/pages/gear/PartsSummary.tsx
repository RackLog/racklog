import { formatDate } from '../../format'
import type { Check, MaterialType } from '../../types'
import { Icon } from '../../ui'
import { GearLine } from './bits'
import { lifespanWarns, partLifespans, partLifespanText, partRecords } from './lifespan'
import './partsSummary.css'

interface PartsSummaryProps {
  type: MaterialType | undefined
  checks: Check[]
  /** The gear's production month, which a part never replaced shares. */
  productionDate: string
  /** False when only waiting inspections are known: then no lifespans, as any part could have been replaced. */
  historyKnown: boolean
}

/**
 * The spare parts of a piece of gear: per part when it was last replaced and
 * how often, its lifespan if it has one, and the number of repairs. Nothing
 * when neither the type nor the history names a part.
 */
export function PartsSummary({ type, checks, productionDate, historyKnown }: PartsSummaryProps) {
  const records = partRecords(type, checks)
  if (records.length === 0) return null
  const lifespans = new Map(historyKnown ? partLifespans(records, productionDate).map((l) => [l.record, l]) : [])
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
        {records.map((row) => {
          const lifespan = lifespans.get(row)
          const warns = lifespan !== undefined && lifespanWarns(lifespan.end)
          return (
            <GearLine
              key={row.name}
              mark={
                warns ? (
                  <Icon name="warning" size={20} filled className="gear-mark gear-ink-warning" />
                ) : (
                  <Icon name="build" size={20} filled={row.count > 0} className="gear-mark gear-ink-neutral" />
                )
              }
              title={
                <>
                  {row.name}
                  {row.unlisted && <span className="gear-flag">nicht mehr in der Liste</span>}
                </>
              }
              sub={
                <>
                  {row.last ? (
                    <>
                      zuletzt getauscht am <time dateTime={row.last.date}>{formatDate(row.last.date)}</time>,{' '}
                      {row.count}-mal
                    </>
                  ) : (
                    'noch nie getauscht'
                  )}
                  {lifespan && <span className="parts-summary-lifespan">{partLifespanText(lifespan)}</span>}
                </>
              }
            />
          )
        })}
      </ul>
    </section>
  )
}
