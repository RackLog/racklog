// The Multimodus' log and settings. They live outside the page, so a trip to
// a piece of gear (or to the form for new gear) and back keeps them, and in
// sessionStorage, so a reload of the tab keeps them too. They belong to one
// user in one organization and are dropped when either changes.

import { useSyncExternalStore } from 'react'
import { pruneDone, type LogEntry, type Mode, type UpdateFields } from './logic'

export interface MultiSettings {
  mode: Mode
  createTypeId: number | null
  /** "YYYY-MM" or "". */
  createMonth: string
  update: UpdateFields
  /** Whether the camera should be scanning while the page is open. */
  camera: boolean
}

export interface MultiState {
  /** "userId:organizationId" */
  owner: string
  entries: LogEntry[]
  /** When each tag was last processed successfully, by doneKey(). */
  done: Record<string, number>
  settings: MultiSettings
}

const STORAGE_KEY = 'racklog.multi'
/** The log keeps this many entries; older ones fall off. */
const MAX_ENTRIES = 500

const defaultSettings: MultiSettings = {
  mode: 'pass',
  createTypeId: null,
  createMonth: '',
  update: { typeId: null, month: '', info: '' },
  camera: false,
}

const empty = (owner: string, settings = defaultSettings): MultiState => ({
  owner,
  entries: [],
  done: {},
  settings,
})

function readStored(): MultiState | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as MultiState
    if (typeof parsed?.owner !== 'string' || !Array.isArray(parsed.entries)) return null
    return {
      ...parsed,
      settings: { ...defaultSettings, ...parsed.settings, update: { ...defaultSettings.update, ...parsed.settings?.update } },
      done: parsed.done ?? {},
    }
  } catch {
    return null
  }
}

function persist(next: MultiState | null): void {
  try {
    if (next) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    else sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage is full or blocked; the log then lasts until the tab is reloaded.
  }
}

let state: MultiState | null = readStored()
const listeners = new Set<() => void>()

function set(next: MultiState): void {
  state = next
  persist(next)
  for (const listener of listeners) listener()
}

let blank: MultiState | null = null

/** What `owner` sees: their state, or a fresh one if the stored one belongs to someone else. */
function snapshot(owner: string): MultiState {
  if (state?.owner === owner) return state
  if (blank?.owner !== owner) {
    // The mode is a habit of the person, not of the organization: keep it,
    // but not the types, which belong to the old organization.
    const samePerson = state !== null && state.owner.split(':')[0] === owner.split(':')[0]
    blank = empty(owner, { ...defaultSettings, mode: samePerson && state ? state.settings.mode : 'pass' })
  }
  return blank
}

/** The state for `owner`, for changing it. */
const current = (owner: string): MultiState => snapshot(owner)

export const multiOwner = (userId: number, organizationId: number): string => `${userId}:${organizationId}`

/** The state of the Multimodus for `owner`; re-renders when it changes. */
export function useMultiState(owner: string): MultiState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => snapshot(owner),
  )
}

/** The current state, for code that runs outside rendering. */
export const getMultiState = (owner: string): MultiState => current(owner)

export function addEntry(owner: string, entry: LogEntry, doneKeys: string[]): void {
  const s = current(owner)
  const done = pruneDone(s.done, entry.at)
  for (const key of doneKeys) done[key] = entry.at
  set({ ...s, entries: [entry, ...s.entries].slice(0, MAX_ENTRIES), done })
}

export function updateEntry(owner: string, id: string, change: Partial<LogEntry>): void {
  const s = current(owner)
  set({ ...s, entries: s.entries.map((e) => (e.id === id ? { ...e, ...change } : e)) })
}

/** Forgets that these keys were processed, e.g. after an undo. */
export function forgetDone(owner: string, keys: string[]): void {
  const s = current(owner)
  const done = { ...s.done }
  for (const key of keys) delete done[key]
  set({ ...s, done })
}

export function clearLog(owner: string): void {
  const s = current(owner)
  set({ ...s, entries: [], done: {} })
}

export function changeSettings(owner: string, change: Partial<MultiSettings>): void {
  const s = current(owner)
  set({ ...s, settings: { ...s.settings, ...change } })
}

/**
 * Drops the log unless it belongs to `owner`. Called when the organization
 * of the page changes, so no log outlives the organization it was made in.
 */
export function forgetMultiLogExcept(owner: string | null): void {
  if (state && state.owner !== owner) {
    state = null
    persist(null)
    for (const listener of listeners) listener()
  }
}
