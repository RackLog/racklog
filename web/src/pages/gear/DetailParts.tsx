import { useState, type ReactNode } from 'react'
import { categoryLabel, checkResultLabel, formatDate, gearMaterialLabel } from '../../format'
import type { Check, MaterialType } from '../../types'
import { Button, buttonClass, Card, Icon } from '../../ui'
import { intervalLabel } from './status'
import { splitStandards } from './util'

const number = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 })

interface FactProps {
  label: string
  children: ReactNode
}

function Fact({ label, children }: FactProps) {
  return (
    <div className="gear-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

export interface ProductCardProps {
  type: MaterialType
  /** Link to the material types page. */
  typesHref: string
}

/** What the manufacturer says about the product, taken from the material type. */
export function ProductCard({ type, typesHref }: ProductCardProps) {
  const standards = splitStandards(type.standards)
  const product = [type.manufacturer, type.model].filter(Boolean).join(' ')
  return (
    <Card
      title="Produktdaten"
      subtitle={
        <>
          Aus dem Materialtyp <a href={typesHref}>{type.name}</a>
        </>
      }
    >
      {(product || type.part_number) && (
        <div className="gear-product-name">
          {product && <span className="gear-product-title">{product}</span>}
          {type.part_number && (
            <span className="gear-product-part">
              Art.-Nr. <span className="gear-mono">{type.part_number}</span>
            </span>
          )}
        </div>
      )}
      <dl className="gear-facts">
        {type.category && <Fact label="Kategorie">{categoryLabel[type.category]}</Fact>}
        {type.material && <Fact label="Material">{gearMaterialLabel[type.material]}</Fact>}
        <Fact label="Prüfintervall">{intervalLabel(type.check_interval_days)}</Fact>
        <Fact label="Lebensdauer">
          {type.lifespan_years ? `${type.lifespan_years} Jahre ab Herstellung` : 'Keine Angabe'}
        </Fact>
        {type.weight_g !== undefined && type.weight_g > 0 && (
          <Fact label="Gewicht">{number.format(type.weight_g)} g</Fact>
        )}
        {type.strength_kn !== undefined && type.strength_kn > 0 && (
          <Fact label="Bruchlast">{number.format(type.strength_kn)} kN</Fact>
        )}
        {type.max_load_kg !== undefined && type.max_load_kg > 0 && (
          <Fact label="Max. Nutzlast">{number.format(type.max_load_kg)} kg</Fact>
        )}
      </dl>
      {standards.length > 0 && (
        <div className="gear-standards">
          <span className="gear-standards-label">Normen</span>
          <ul aria-label="Normen">
            {standards.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
      )}
      {(type.manual_url || type.product_url) && (
        <div className="actions">
          {type.manual_url && (
            <a
              className={buttonClass('tonal', 'md')}
              href={type.manual_url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="menu-book" size={20} />
              <span className="btn-label">Gebrauchsanleitung</span>
              <Icon name="open-in-new" size={18} />
            </a>
          )}
          {type.product_url && (
            <a
              className={buttonClass('outlined', 'md')}
              href={type.product_url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="btn-label">Produktseite</span>
              <Icon name="open-in-new" size={18} />
            </a>
          )}
        </div>
      )}
    </Card>
  )
}

const SHOWN_CHECKS = 6

/** The inspection history, newest first, as a vertical timeline. */
export function CheckTimeline({ checks }: { checks: Check[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? checks : checks.slice(0, SHOWN_CHECKS)
  if (checks.length === 0) {
    return <p className="muted">Für dieses Material ist noch keine Prüfung erfasst.</p>
  }
  return (
    <>
      <ol className="gear-timeline">
        {shown.map((check, index) => {
          const passed = check.result === 'Passed'
          return (
            <li
              key={check.id}
              className={`gear-timeline-item ${passed ? 'is-passed' : 'is-discarded'}${index === 0 ? ' is-latest' : ''}`}
            >
              <span className="gear-timeline-dot" aria-hidden="true">
                <Icon name={passed ? 'check' : 'close'} size={18} />
              </span>
              <div className="gear-timeline-body">
                <span className="gear-timeline-result">
                  {checkResultLabel[check.result]}
                  {index === 0 && <span className="gear-timeline-tag">Letzte Prüfung</span>}
                  {check.pending && <span className="gear-timeline-tag">Noch nicht übertragen</span>}
                </span>
                <span className="gear-timeline-meta">
                  <time dateTime={check.date}>{formatDate(check.date)}</time>
                  {' · '}
                  {check.checked_by_name || 'Prüfer unbekannt'}
                </span>
              </div>
            </li>
          )
        })}
      </ol>
      {checks.length > SHOWN_CHECKS && (
        <div>
          <Button variant="text" icon={all ? 'expand-less' : 'expand-more'} onClick={() => setAll(!all)}>
            {all ? 'Weniger anzeigen' : `Alle ${checks.length} Prüfungen anzeigen`}
          </Button>
        </div>
      )}
    </>
  )
}
