import { useEffect, useState } from 'react'
import { Skeleton } from '../../ui'

/**
 * The QR code of a link. The writer loads on first use; without it (offline,
 * old browser) nothing is shown and the link itself still works.
 */
export function SignOffQr({ url }: { url: string }) {
  const [drawn, setDrawn] = useState<{ url: string; src: string | null } | null>(null)

  useEffect(() => {
    let cancelled = false
    import('./signOffQrCode')
      .then(({ qrSvg }) => qrSvg(url))
      .then(
        (svg) => !cancelled && setDrawn({ url, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` }),
        () => !cancelled && setDrawn({ url, src: null }),
      )
    return () => {
      cancelled = true
    }
  }, [url])

  if (drawn?.url !== url) {
    return (
      <div className="signoff-qr" aria-busy="true">
        <Skeleton shape="rect" width="100%" height="100%" />
      </div>
    )
  }
  if (!drawn.src) return null
  return (
    <div className="signoff-qr">
      <img src={drawn.src} alt="QR-Code des Links" />
    </div>
  )
}
