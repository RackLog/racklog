import { useId, useState } from 'react'
import { Button, Notice } from '../ui'
import './InviteShare.css'

export interface InviteShareProps {
  /** The full invitation link. */
  url: string
  /** Prefilled message; the link is added below it when sharing. */
  text: string
  /** Title for the share sheet, e.g. "Einladung zu Halle Nord". */
  title: string
}

/**
 * Two ways to pass on a freshly created invitation: with an editable
 * message (share sheet where available, else copied), or the bare link.
 */
export function InviteShare({ url, text: initial, title }: InviteShareProps) {
  const id = useId()
  const [text, setText] = useState(initial)
  const [done, setDone] = useState<'text' | 'link' | null>(null)
  const [failed, setFailed] = useState(false)
  const canShare = typeof navigator.share === 'function'
  const full = `${text.trim()}\n\n${url}`

  async function copy(value: string, what: 'text' | 'link') {
    setFailed(false)
    try {
      await navigator.clipboard.writeText(value)
      setDone(what)
    } catch {
      setFailed(true)
    }
  }

  async function shareText() {
    if (!canShare) return copy(full, 'text')
    try {
      await navigator.share({ title, text: full })
    } catch (err) {
      // AbortError: the user closed the sheet. Anything else: fall back to copying.
      if (!(err instanceof DOMException && err.name === 'AbortError')) await copy(full, 'text')
    }
  }

  return (
    <div className="invite-share">
      <label className="invite-share-label" htmlFor={id}>
        Einladungstext
      </label>
      <textarea
        id={id}
        className="invite-share-text"
        rows={4}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <code className="invite-share-url">{url}</code>
      <div className="invite-share-actions">
        <Button icon={done === 'text' ? 'check' : canShare ? 'open-in-new' : 'content-copy'} onClick={() => void shareText()}>
          {done === 'text' ? 'Text kopiert' : 'Mit Einladungstext teilen'}
        </Button>
        <Button variant="tonal" icon={done === 'link' ? 'check' : 'link'} onClick={() => void copy(url, 'link')}>
          {done === 'link' ? 'Link kopiert' : 'Nur Link kopieren'}
        </Button>
      </div>
      {failed && (
        <Notice variant="warning">Kopieren war nicht möglich. Markiere den Text oder Link und kopiere ihn selbst.</Notice>
      )}
    </div>
  )
}
