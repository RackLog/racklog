import { link } from '../route'
import { useSession } from '../session'
import { Icon, Modal } from '../ui'
import { allowed, DESTINATIONS, MORE_SECTIONS, type Section } from './destinations'

export interface MoreSheetProps {
  open: boolean
  current: Section | null
  onClose: () => void
}

/** The destinations that do not fit into the phone's navigation bar. */
export function MoreSheet({ open, current, onClose }: MoreSheetProps) {
  const { organization, path } = useSession()
  const sections = MORE_SECTIONS.filter((s) => allowed(s, organization.role))

  return (
    <Modal open={open} title="Mehr" onClose={onClose}>
      <nav className="more-grid" aria-label="Weitere Bereiche">
        {sections.map((section) => {
          const destination = DESTINATIONS[section]
          const active = section === current
          return (
            <a
              key={section}
              className={active ? 'more-tile is-active' : 'more-tile'}
              href={link(path(`/${section}`))}
              aria-current={active ? 'page' : undefined}
              onClick={onClose}
            >
              <span className="more-tile-icon">
                <Icon name={destination.icon} filled={active} />
              </span>
              <span>{section === 'typen' ? 'Materialtypen' : destination.label}</span>
            </a>
          )
        })}
      </nav>
      <nav className="more-links" aria-label="Konto">
        <a className="more-link" href={link('/organisationen')} onClick={onClose}>
          <Icon name="apartment" />
          <span>Alle Organisationen</span>
          <Icon name="chevron-right" />
        </a>
        <a className="more-link" href={link('/konto')} onClick={onClose}>
          <Icon name="person" />
          <span>Mein Konto</span>
          <Icon name="chevron-right" />
        </a>
      </nav>
    </Modal>
  )
}
