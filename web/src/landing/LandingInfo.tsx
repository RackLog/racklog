import { useEffect, useState } from 'react'
import { getImprint } from '../api'
import { link } from '../route'
import { Icon, type IconName } from '../ui'
import './landing.css'

export const GITHUB_URL = 'https://github.com/RackLog/racklog'

const features: { icon: IconName; title: string; text: string }[] = [
  {
    icon: 'qr-code-scanner',
    title: 'Erfassen per Scan',
    text: 'Material per NFC, QR-Code oder Data Matrix erfassen, mit Typ, Herstelldatum und Notizen.',
  },
  {
    icon: 'fact-check',
    title: 'Prüfen und dokumentieren',
    text: 'Prüfungen mit Ergebnis und Prüfer festhalten, Prüffristen je Materialtyp im Blick behalten.',
  },
  {
    icon: 'description',
    title: 'Import und Bericht',
    text: 'Bestandslisten per CSV übernehmen, Prüfberichte als PDF ausgeben.',
  },
  {
    icon: 'group',
    title: 'Organisationen und Rollen',
    text: 'Mehrere Organisationen in einer Installation, jede mit eigenem Material und vier Rollen.',
  },
]

/** The GitHub mark, inline because ui/icons holds no brand logos. */
function GitHubMark() {
  return (
    <svg className="landing-github-mark" viewBox="0 0 16 16" width="20" height="20" aria-hidden="true">
      <path
        fill="currentColor"
        d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
      />
    </svg>
  )
}

/**
 * What RackLog is, for visitors who are not signed in: shown beside the
 * login form on wide screens and below it on phones.
 */
export function LandingInfo() {
  const [hasImprint, setHasImprint] = useState(false)
  useEffect(() => {
    let cancelled = false
    getImprint().then((text) => !cancelled && setHasImprint(!!text))
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <section className="landing-info" aria-labelledby="landing-info-title">
      <h2 id="landing-info-title" className="landing-title">
        PSA-Verwaltung für Vereine, Kletterwälder und Betriebe
      </h2>
      <p className="landing-lead">
        RackLog verwaltet persönliche Schutzausrüstung: Kletter- und Sicherungsmaterial
        erfassen, Prüfungen festhalten und die Prüfhistorie jedes Teils nachweisen.
      </p>

      <ul className="landing-features">
        {features.map((f) => (
          <li key={f.title} className="landing-feature">
            <span className="landing-feature-icon" aria-hidden="true">
              <Icon name={f.icon} size={20} />
            </span>
            <span>
              <strong>{f.title}</strong>
              <span className="landing-feature-text">{f.text}</span>
            </span>
          </li>
        ))}
      </ul>

      <div className="landing-facts">
        <div className="landing-fact">
          <Icon name="shield" size={20} />
          <p>
            <strong>Selbst betreiben.</strong> RackLog läuft auf eurem eigenen Server, per Docker
            Compose mit PostgreSQL. Eure Daten bleiben bei euch.
          </p>
        </div>
        <div className="landing-fact">
          <Icon name="menu-book" size={20} />
          <p>
            <strong>Source-available.</strong> Der Quellcode ist offen einsehbar, unter der
            Elastic License 2.0.
          </p>
        </div>
      </div>

      <nav className="landing-links" aria-label="Mehr über RackLog">
        <a className="landing-link" href={GITHUB_URL} target="_blank" rel="noreferrer">
          <GitHubMark />
          GitHub
          <Icon name="open-in-new" size={16} />
        </a>
        <a className="landing-link" href={`${GITHUB_URL}#run-it`} target="_blank" rel="noreferrer">
          <Icon name="download" size={20} />
          Installation
          <Icon name="open-in-new" size={16} />
        </a>
        <a className="landing-link" href={`${GITHUB_URL}/issues`} target="_blank" rel="noreferrer">
          <Icon name="edit-note" size={20} />
          Fehler melden
          <Icon name="open-in-new" size={16} />
        </a>
        <a className="landing-link" href={`${GITHUB_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer">
          <Icon name="description" size={20} />
          Lizenz
          <Icon name="open-in-new" size={16} />
        </a>
        {hasImprint && (
          <a className="landing-link" href={link('/impressum')}>
            <Icon name="info" size={20} />
            Impressum
          </a>
        )}
      </nav>
    </section>
  )
}
