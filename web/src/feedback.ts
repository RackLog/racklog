// Sounds and vibration, so the inspector knows the outcome of a scan without
// looking at the screen. The tones are generated with Web Audio; there are no
// audio files. There is no mute switch in the app: the sound is always on and
// follows the device's own volume and silent mode.

export type FeedbackKind = 'success' | 'warning' | 'error'

type AudioContextConstructor = typeof AudioContext

let context: AudioContext | null = null

function audio(): AudioContext | null {
  if (context) return context
  const Constructor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext
  if (!Constructor) return null
  try {
    context = new Constructor()
  } catch {
    return null
  }
  return context
}

/**
 * Browsers only let a page play sound after the user touched it. Call this
 * from a tap or key press; later sounds (e.g. after a camera scan) then work.
 */
export function unlockAudio(): void {
  const ctx = audio()
  if (ctx?.state === 'suspended') void ctx.resume().catch(() => undefined)
}

interface Tone {
  /** Hz */
  frequency: number
  /** Seconds after the start. */
  start: number
  /** Seconds. */
  duration: number
  type: OscillatorType
}

// Rising and bright for success, two even beeps for a warning, low and
// falling for an error: different in pitch, rhythm and timbre.
const melodies: Record<FeedbackKind, Tone[]> = {
  success: [
    { frequency: 880, start: 0, duration: 0.08, type: 'sine' },
    { frequency: 1320, start: 0.09, duration: 0.12, type: 'sine' },
  ],
  warning: [
    { frequency: 660, start: 0, duration: 0.12, type: 'triangle' },
    { frequency: 660, start: 0.18, duration: 0.12, type: 'triangle' },
  ],
  error: [
    { frequency: 330, start: 0, duration: 0.18, type: 'square' },
    { frequency: 220, start: 0.2, duration: 0.28, type: 'square' },
  ],
}

const vibrations: Record<FeedbackKind, number[]> = {
  success: [40],
  warning: [70, 60, 70],
  error: [200, 80, 200],
}

function play(kind: FeedbackKind): void {
  const ctx = audio()
  if (!ctx) return
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
  const now = ctx.currentTime + 0.01
  // Square waves are much louder than sine waves at the same gain.
  const level = kind === 'error' ? 0.08 : 0.2
  for (const tone of melodies[kind]) {
    const oscillator = ctx.createOscillator()
    const gain = ctx.createGain()
    oscillator.type = tone.type
    oscillator.frequency.value = tone.frequency
    gain.gain.setValueAtTime(0.0001, now + tone.start)
    gain.gain.exponentialRampToValueAtTime(level, now + tone.start + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + tone.start + tone.duration)
    oscillator.connect(gain).connect(ctx.destination)
    oscillator.start(now + tone.start)
    oscillator.stop(now + tone.start + tone.duration + 0.02)
  }
}

/** Plays the sound of `kind` and vibrates where the device can. */
export function signal(kind: FeedbackKind): void {
  try {
    play(kind)
  } catch {
    // No sound on this device; the screen and the vibration still tell.
  }
  navigator.vibrate?.(vibrations[kind])
}
