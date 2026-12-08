import { checkLabel, formatDate } from '../format'
import type { SignOffItem } from '../types'
import { Badge, type BadgeVariant } from '../ui'
import './signOff.css'

const variant = (item: SignOffItem): BadgeVariant =>
  item.result === 'Discarded' ? 'danger' : item.repair ? 'primary' : 'success'

/** The inspections a sign-off covers: tag or name, type, date and result. */
export function SignOffItemList({ items }: { items: SignOffItem[] }) {
  return (
    <ul className="sign-off-items" aria-label="Prüfungen">
      {items.map((item, index) => (
        // The public lookup has no IDs, and deleted inspections lose theirs.
        <li key={index} className="sign-off-item">
          <div className="sign-off-item-text">
            <span className={item.tag_id ? 'sign-off-item-name is-tag' : 'sign-off-item-name'}>
              {item.tag_id || item.alt_name || '–'}
            </span>
            <span className="sign-off-item-meta">
              {item.material_type} · geprüft {formatDate(item.check_date)}
              {item.checked_by_name ? ` von ${item.checked_by_name}` : ''}
            </span>
          </div>
          <Badge variant={variant(item)}>{checkLabel(item)}</Badge>
        </li>
      ))}
    </ul>
  )
}
