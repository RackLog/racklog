// Computes the Material 3 color roles for a seed color. Pure and free of DOM
// access, so both the runtime theming (theme.ts) and the generator of the
// static defaults in tokens.css (scripts/generate-tokens.ts) use exactly the
// same code path.

import {
  argbFromHex,
  Blend,
  Hct,
  hexFromArgb,
  MaterialDynamicColors as C,
  SchemeTonalSpot,
  TonalPalette,
  type DynamicColor,
} from '@material/material-color-utilities'

/** The RackLog teal. Used when an organization has no color of its own. */
export const DEFAULT_SEED = '#0f766e'

const HEX = /^#[0-9a-fA-F]{6}$/

/** Whether `value` is a usable "#rrggbb" seed. */
export const isSeed = (value: string | null | undefined): value is string =>
  typeof value === 'string' && HEX.test(value)

/** CSS custom property name (without "--md-") and the dynamic color behind it. */
const ROLES: [string, DynamicColor][] = [
  ['primary', C.primary],
  ['on-primary', C.onPrimary],
  ['primary-container', C.primaryContainer],
  ['on-primary-container', C.onPrimaryContainer],
  ['secondary', C.secondary],
  ['on-secondary', C.onSecondary],
  ['secondary-container', C.secondaryContainer],
  ['on-secondary-container', C.onSecondaryContainer],
  ['tertiary', C.tertiary],
  ['on-tertiary', C.onTertiary],
  ['tertiary-container', C.tertiaryContainer],
  ['on-tertiary-container', C.onTertiaryContainer],
  ['error', C.error],
  ['on-error', C.onError],
  ['error-container', C.errorContainer],
  ['on-error-container', C.onErrorContainer],
  ['surface', C.surface],
  ['surface-dim', C.surfaceDim],
  ['surface-bright', C.surfaceBright],
  ['surface-container-lowest', C.surfaceContainerLowest],
  ['surface-container-low', C.surfaceContainerLow],
  ['surface-container', C.surfaceContainer],
  ['surface-container-high', C.surfaceContainerHigh],
  ['surface-container-highest', C.surfaceContainerHighest],
  ['on-surface', C.onSurface],
  ['on-surface-variant', C.onSurfaceVariant],
  ['outline', C.outline],
  ['outline-variant', C.outlineVariant],
  ['inverse-surface', C.inverseSurface],
  ['inverse-on-surface', C.inverseOnSurface],
  ['inverse-primary', C.inversePrimary],
  ['scrim', C.scrim],
  ['shadow', C.shadow],
]

// Status colors M3 does not define. They are fixed hues, nudged towards the
// seed so they sit well next to an organization's own color.
const CUSTOM: [string, string][] = [
  ['success', '#2e7d32'],
  ['warning', '#b26a00'],
]

/** Light and dark role values, keyed by role name without the "--md-" prefix. */
export type ColorRoles = Record<string, string>

export function colorRoles(seedHex: string, dark: boolean): ColorRoles {
  const seed = argbFromHex(isSeed(seedHex) ? seedHex : DEFAULT_SEED)
  const scheme = new SchemeTonalSpot(Hct.fromInt(seed), dark, 0)
  const roles: ColorRoles = {}
  for (const [name, color] of ROLES) roles[name] = hexFromArgb(color.getArgb(scheme))

  for (const [name, hex] of CUSTOM) {
    const palette = TonalPalette.fromInt(Blend.harmonize(argbFromHex(hex), seed))
    roles[name] = hexFromArgb(palette.tone(dark ? 80 : 40))
    roles[`on-${name}`] = hexFromArgb(palette.tone(dark ? 20 : 100))
    roles[`${name}-container`] = hexFromArgb(palette.tone(dark ? 30 : 90))
    roles[`on-${name}-container`] = hexFromArgb(palette.tone(dark ? 90 : 10))
  }
  return roles
}

/** The roles as CSS declarations, e.g. "--md-primary: #006a63;". */
export const rolesToCss = (roles: ColorRoles, indent = '  '): string =>
  Object.entries(roles)
    .map(([name, value]) => `${indent}--md-${name}: ${value};`)
    .join('\n')

/**
 * Container colors for an avatar with its own seed (an organization's color
 * or a hue derived from a name), for light and dark.
 */
export function avatarColors(seedHex: string | null, fallbackKey: string) {
  const palette = isSeed(seedHex)
    ? TonalPalette.fromInt(argbFromHex(seedHex))
    : TonalPalette.fromHueAndChroma(hashHue(fallbackKey), 36)
  return {
    lightBg: hexFromArgb(palette.tone(90)),
    lightFg: hexFromArgb(palette.tone(10)),
    darkBg: hexFromArgb(palette.tone(30)),
    darkFg: hexFromArgb(palette.tone(90)),
  }
}

function hashHue(text: string): number {
  let hash = 0
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) | 0
  return Math.abs(hash) % 360
}
