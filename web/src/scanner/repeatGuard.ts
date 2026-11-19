// Decides whether a code read again and again from a live camera (or an NFC
// reader) is a new scan. A code that stays in view is read many times a
// second; it counts once, and again only after it has been out of view for a
// moment. No imports, so it can be tried out on its own.

export interface RepeatGuardOptions {
  /**
   * How long a code must not have been read before it counts again, in
   * milliseconds. Frames that fail to decode do not prove the code is gone,
   * so this is a time rather than a number of frames.
   */
  goneAfterMs: number
}

export interface RepeatGuard {
  /** Whether `text`, read at `now`, is a new scan. Remembers it either way. */
  accept(text: string, now: number): boolean
  /** Forgets the last code, so the next reading of it counts. */
  reset(): void
}

export function createRepeatGuard({ goneAfterMs }: RepeatGuardOptions): RepeatGuard {
  let last: string | null = null
  let lastSeen = -Infinity

  return {
    accept(text, now) {
      const same = text === last && now - lastSeen < goneAfterMs
      last = text
      lastSeen = now
      return !same
    },
    reset() {
      last = null
      lastSeen = -Infinity
    },
  }
}
