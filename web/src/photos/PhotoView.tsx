import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Icon, IconButton } from '../ui'
import { usePhotoUrl, type PhotoSource } from './usePhotoUrl'
import './photos.css'

export type { PhotoSource } from './usePhotoUrl'

export interface PhotoThumbProps {
  source: PhotoSource
  /** What the photo shows, e.g. "Foto der Prüfung vom 01.06.2025". */
  label: string
  onOpen: () => void
}

/** A small square preview that opens the photo. */
export function PhotoThumb({ source, label, onOpen }: PhotoThumbProps) {
  const url = usePhotoUrl(source)
  return (
    <button type="button" className="photo-thumb" onClick={onOpen} aria-label={label} title={label}>
      {url ? <img src={url} alt="" /> : <Icon name="image" size={20} />}
    </button>
  )
}

export interface PhotoViewerProps {
  source: PhotoSource
  label: string
  onClose: () => void
  /** Offered only when set, e.g. for inspectors. */
  onDelete?: () => void
}

/** The photo over the whole screen. Escape, the close button or a tap beside the photo close it. */
export function PhotoViewer({ source, label, onClose, onDelete }: PhotoViewerProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const url = usePhotoUrl(source)

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  return createPortal(
    <dialog
      ref={ref}
      className="photo-viewer"
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="photo-viewer-bar">
        {onDelete && <IconButton icon="delete" label="Foto löschen" onClick={onDelete} />}
        <IconButton icon="close" label="Schließen" onClick={onClose} />
      </div>
      {url ? (
        <img className="photo-viewer-image" src={url} alt={label} />
      ) : url === '' ? (
        <p className="photo-viewer-note">Foto nicht verfügbar</p>
      ) : (
        <p className="photo-viewer-note">Lädt …</p>
      )}
    </dialog>,
    document.body,
  )
}
