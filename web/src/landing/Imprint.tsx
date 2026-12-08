import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { getImprint } from '../api'
import { Button, Icon, LoadingIndicator, Notice } from '../ui'
import { GITHUB_URL } from './LandingInfo'
import './landing.css'

/** Who develops RackLog. The same on every installation, unlike the Impressum above it. */
const DEVELOPER = 'Mark Nilges (NitroTech)'

// Web addresses and email addresses in the text become links.
const LINK = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g

/** The text with its web and email addresses as links. */
function linkify(text: string): ReactNode[] {
  return text.split(LINK).map((part, index) => {
    // split with a capturing group puts the matches at the odd places.
    if (index % 2 === 0) return <Fragment key={index}>{part}</Fragment>
    const href = part.includes('@') && !part.startsWith('http') ? `mailto:${part}` : part
    return (
      <a key={index} href={href} target={href.startsWith('http') ? '_blank' : undefined} rel="noreferrer">
        {part}
      </a>
    )
  })
}

/**
 * The Impressum page (#/impressum). On top the Impressum of whoever runs this
 * installation, written in the admin area; they are the provider of the
 * service. Below, the same on every installation, who develops RackLog and
 * under which license. Shown whether or not someone is signed in; onDone
 * leaves the page, to the login or to the app.
 */
export function Imprint({ onDone }: { onDone: () => void }) {
  // undefined: still loading. null: could not be loaded.
  const [text, setText] = useState<string | null | undefined>(undefined)

  useEffect(() => {
    let cancelled = false
    getImprint().then((imprint) => !cancelled && setText(imprint))
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <main className="login imprint">
      <section className="login-hero login-hero-alone" aria-hidden="true">
        <span className="login-mark">
          <Icon name="racklog" size={44} />
        </span>
        <p className="login-brand">RackLog</p>
        <p className="login-tagline">PSA erfassen, prüfen und dokumentieren</p>
      </section>

      <section className="login-panel">
        <article className="login-form">
          <header className="login-header">
            <h1>Impressum</h1>
            <p className="muted">Betreiber dieser Installation</p>
          </header>
          {text === undefined ? (
            <LoadingIndicator label="Impressum wird geladen" />
          ) : text === null ? (
            <Notice variant="error">
              Das Impressum konnte nicht geladen werden. Bitte später erneut versuchen.
            </Notice>
          ) : text ? (
            <p className="imprint-text">{linkify(text)}</p>
          ) : (
            <Notice>Für diese Installation ist kein Impressum hinterlegt.</Notice>
          )}

          <section className="imprint-about" aria-labelledby="imprint-about-title">
            <h2 id="imprint-about-title">Über RackLog</h2>
            <p>
              Diese Installation nutzt RackLog, eine Software zur Verwaltung persönlicher
              Schutzausrüstung. RackLog wird von {DEVELOPER} entwickelt. Der Quellcode ist öffentlich
              einsehbar, unter der Elastic License 2.0.
            </p>
            <p>
              Verantwortlich für diese Installation und die darin gespeicherten Daten ist ihr
              Betreiber, nicht der Entwickler der Software.
            </p>
            <p className="imprint-about-links">
              <a href={GITHUB_URL} target="_blank" rel="noreferrer">
                Quellcode auf GitHub
              </a>
              <a href={`${GITHUB_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer">
                Lizenz
              </a>
            </p>
          </section>

          <Button variant="tonal" icon="arrow-back" onClick={onDone}>
            Zurück zu RackLog
          </Button>
        </article>
      </section>
    </main>
  )
}
