import { useState, type ReactNode } from 'react'
import { categoryLabel, checkLabel, gearMaterialLabel } from '../../format'
import type { Check, MaterialType } from '../../types'
import { Button, Icon } from '../../ui'
import { ExternalLink, GearLine, StateWord } from './bits'
import { joinParts } from './joinParts'
import { intervalLabel } from './status'
import { formatDateTime, splitStandards } from './util'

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
      {Boolean(type.lifespan_years) && <Fact label="Lebensdauer">{type.lifespan_years} Jahre ab Herstellung</Fact>}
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

/** The inspection history, newest first, one row per inspection with date and time. */
export function CheckHistory({ checks }: { checks: Check[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? checks : checks.slice(0, SHOWN_CHECKS)
  if (checks.length === 0) return <p className="gear-empty-line">Noch keine Prüfung</p>
  return (
    <>
      <ul className="gear-lines" aria-label="Prüfungen, neueste zuerst">
        {shown.map((check, index) => {
          const passed = check.result === 'Passed'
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
                  {formatDateTime(check.date)}
                </time>,
                check.checked_by_name || 'Prüfer unbekannt',
              )}
              note={check.note}
            />
          )
        })}
      </ul>
      {checks.length > SHOWN_CHECKS && (
        <Button variant="text" size="sm" icon={all ? 'expand-less' : 'expand-more'} onClick={() => setAll(!all)}>
          {all ? 'Weniger' : `Alle ${checks.length}`}
        </Button>
      )}
    </>
  )
}
