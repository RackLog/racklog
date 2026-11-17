// Runtime theming: the color roles of an organization's seed color replace
// the static defaults from tokens.css, for light and dark mode alike.

import { colorRoles, DEFAULT_SEED, isSeed, rolesToCss } from './colorScheme'

const STYLE_ID = 'md-dynamic-theme'

let applied: string | null = null

/**
 * Themes the whole app from `seedHex` ("#rrggbb"). null or an invalid value
 * restores the default teal. Also updates <meta name="theme-color">, so the
 * browser's own bars match the top app bar.
 */
export function applyTheme(seedHex: string | null): void {
  const seed = isSeed(seedHex) ? seedHex.toLowerCase() : DEFAULT_SEED
  if (seed === applied) return
  applied = seed

  const light = colorRoles(seed, false)
  const dark = colorRoles(seed, true)

  // A stylesheet rather than inline styles on <html>: only a stylesheet can
  // carry both schemes and let prefers-color-scheme pick between them.
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null
  if (seed === DEFAULT_SEED) {
    style?.remove()
  } else {
    if (!style) {
      style = document.createElement('style')
      style.id = STYLE_ID
      document.head.append(style)
    }
    style.textContent = `:root {\n${rolesToCss(light)}\n}\n@media (prefers-color-scheme: dark) {\n  :root {\n${rolesToCss(dark, '    ')}\n  }\n}\n`
  }

  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const isDark = meta.media.includes('dark')
    meta.content = (isDark ? dark : light).surface
  }
}
