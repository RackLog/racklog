// The rules of the Multimodus that need no server: modes, the log entries,
// the five-minute window for double scans and the counters. Only type
// imports, so it can be tried out on its own (see the report of this change).

/** What a scan does. */
export type Mode = 'pass' | 'discard' | 'create' | 'update'

export const MODES: Mode[] = ['pass', 'discard', 'create', 'update']

export const modeLabel: Record<Mode, string> = {
  pass: 'Bestanden',
  discard: 'Aussondern',
  create: 'Anlegen',
  update: 'Ändern',
}

/** For "?modus=…" links, e.g. from the bulk edit page. */
export const modeSlug: Record<Mode, string> = {
  pass: 'bestanden',
  discard: 'aussondern',
  create: 'anlegen',
  update: 'aendern',
}

export function modeFromSlug(slug: string | null): Mode | null {
  const found = MODES.find((mode) => modeSlug[mode] === slug)
  return found ?? null
}

/** A tag processed successfully within this time is not processed again. */
export const DUPLICATE_WINDOW_MS = 5 * 60_000

export type EntryStatus = 'success' | 'warning' | 'error' | 'undone'

/** A piece of gear as the log shows it. */
export interface LogPiece {
  id: number
  name: string
  /** Empty for gear without a tag. */
  tag: string
  type: string
}

export interface UndoPiece {
  id: number
  name: string
  /** The inspection that discarded the piece. */
  clientId: string
  /** Whether it was still waiting on this device when it was recorded. */
  queued: boolean
}

export interface UndoInfo {
  pieces: UndoPiece[]
  /** The group the pieces formed, to put them back together. */
  groupName?: string
  /** The group a single discarded piece was in, to put it back. */
  groupId?: number
  state: 'ready' | 'busy' | 'failed'
}

export interface LogEntry {
  id: string
  /** Milliseconds since the epoch. */
  at: number
  /** The tag ID as scanned or typed. */
  tag: string
  mode: Mode
  status: EntryStatus
  /** What happened, in a few words: "Bestanden", "Nicht gefunden". */
  title: string
  /** The details in one or two sentences. */
  text: string
  /** The scanned piece, if it was found or created. */
  material?: LogPiece
  /** Other pieces that were processed with it, e.g. the rest of its group. */
  group?: LogPiece[]
  /** How many pieces got the mode's action; counts towards the tally. */
  affected: number
  /** Whether inspections of this entry wait on the device. */
  queued?: boolean
  /** An action offered next to the entry. */
  action?: 'create' | 'open'
  undo?: UndoInfo
}

/** The fields the "Ändern" mode sets; empty ones stay as they are. */
export interface UpdateFields {
  typeId: number | null
  month: string
  info: string
}

export const hasUpdate = (fields: UpdateFields): boolean =>
  fields.typeId !== null || fields.month !== '' || fields.info.trim() !== ''

/**
 * The key under which a successful scan is remembered. Per mode: a piece
 * just passed can still be discarded when damage turns up. For "Ändern" the
 * fields belong to the key, so new values apply to pieces changed before.
 */
export function doneKey(mode: Mode, tag: string, update?: UpdateFields): string {
  const base = `${mode}:${tag.trim().toLowerCase()}`
  if (mode !== 'update' || !update) return base
  return `${base}:${update.typeId ?? ''}|${update.month}|${update.info.trim()}`
}

/** How long ago `key` was processed, if within the window; else null. */
export function recentlyDone(
  done: Record<string, number>,
  key: string,
  now: number,
  windowMs = DUPLICATE_WINDOW_MS,
): number | null {
  const at = done[key]
  if (at === undefined) return null
  const ago = now - at
  return ago >= 0 && ago < windowMs ? ago : null
}

/** Drops what has left the window, so the map does not grow all day. */
export function pruneDone(
  done: Record<string, number>,
  now: number,
  windowMs = DUPLICATE_WINDOW_MS,
): Record<string, number> {
  const kept: Record<string, number> = {}
  for (const [key, at] of Object.entries(done)) {
    if (now - at < windowMs) kept[key] = at
  }
  return kept
}

/** "vor 40 s", "vor 2 min", "gerade eben". */
export function formatAgo(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 2) return 'gerade eben'
  if (seconds < 60) return `vor ${seconds} s`
  return `vor ${Math.floor(seconds / 60)} min`
}

/** The title of a duplicate entry, by mode. */
export const doneTitle: Record<Mode, string> = {
  pass: 'Schon geprüft',
  discard: 'Schon ausgesondert',
  create: 'Schon angelegt',
  update: 'Schon geändert',
}

export interface Tally {
  pass: number
  discard: number
  create: number
  update: number
  warning: number
  error: number
  undone: number
}

/** Pieces per action and entries per problem. */
export function tally(entries: LogEntry[]): Tally {
  const t: Tally = { pass: 0, discard: 0, create: 0, update: 0, warning: 0, error: 0, undone: 0 }
  for (const entry of entries) {
    if (entry.status === 'error') t.error++
    else if (entry.status === 'warning') t.warning++
    else if (entry.status === 'undone') t.undone++
    // A warning can still have done something, e.g. one piece of a group.
    if (entry.status !== 'undone') t[entry.mode] += entry.affected
  }
  return t
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** "23 geprüft · 1 Warnung · 2 Fehler"; only what is not zero. */
export function tallyParts(t: Tally): { key: keyof Tally; text: string }[] {
  const parts: { key: keyof Tally; text: string }[] = []
  if (t.pass) parts.push({ key: 'pass', text: `${t.pass} geprüft` })
  if (t.discard) parts.push({ key: 'discard', text: `${t.discard} ausgesondert` })
  if (t.create) parts.push({ key: 'create', text: `${t.create} angelegt` })
  if (t.update) parts.push({ key: 'update', text: `${t.update} geändert` })
  if (t.warning) parts.push({ key: 'warning', text: plural(t.warning, 'Warnung', 'Warnungen') })
  if (t.error) parts.push({ key: 'error', text: plural(t.error, 'Fehler', 'Fehler') })
  if (t.undone) parts.push({ key: 'undone', text: `${t.undone} rückgängig` })
  return parts
}

/** Why a tag cannot be used for new gear, or null if it can. Same rule as the form. */
export function tagProblem(tag: string): string | null {
  const length = tag.trim().length
  if (length < 5) return 'mind. 5 Zeichen'
  if (length > 100) return 'höchstens 100 Zeichen'
  return null
}

/** "SET-0001, HMS 2 und Gurt 3". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} und ${names[names.length - 1]}`
}
