// Preset seed colors for organizations, shown by ColorPicker.

export interface ColorPreset {
  /** "#rrggbb" */
  value: string
  /** Name for screen readers and the tooltip, e.g. "Blau". */
  name: string
}

/**
 * Seeds that give clearly different, pleasant schemes. Material's tonal spot
 * scheme mutes every seed, so they are saturated on purpose.
 */
export const COLOR_PRESETS: ColorPreset[] = [
  { value: '#1e5aa8', name: 'Blau' },
  { value: '#0277bd', name: 'Himmelblau' },
  { value: '#5b4bb7', name: 'Violett' },
  { value: '#b4236c', name: 'Beere' },
  { value: '#c62828', name: 'Rot' },
  { value: '#e8710a', name: 'Orange' },
  { value: '#c9a227', name: 'Senfgelb' },
  { value: '#3b7d23', name: 'Grün' },
  { value: '#7a5230', name: 'Braun' },
  { value: '#56677a', name: 'Schiefer' },
]
