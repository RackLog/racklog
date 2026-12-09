// Inspections recorded without a connection. They wait here until the server
// can be reached, and meanwhile they are laid over the stored gear so the
// inspector sees their own work.

import { useSyncExternalStore } from 'react'
import type { Check, CheckResult, MaterialDetail, MaterialSummary, RepairPart } from '../types'
import { OUTBOX, readAll, remove, write } from './db'

export interface PendingCheck {
  /** Identifies the inspection on the server, so sending it twice stores it once. */
  client_id: string
  user_id: number
  organization_id: number
  material_id: number
  /** For the list of waiting inspections. */
  material_name: string
  result: CheckResult
  /** What the inspector wrote down. */
  note?: string
  /** A passed inspection that documents a repair and puts the gear back into use. */
  repair?: boolean
  /**
   * Spare parts replaced in the repair, with their names for the history
   * until the server confirms it. Missing in inspections stored before parts.
   */
  parts?: RepairPart[]
  /** When the inspection took place: an ISO timestamp, or "YYYY-MM-DD". */
  date: string
  /** The inspector's name, for the history until the server confirms it. */
  checked_by_name: string
  /** ISO timestamp of when it was recorded on this device. */
  created_at: string
  /** Why the server turned it down. Such an inspection is not sent again. */
  error?: string
}

let pending: PendingCheck[] = []
let loaded: Promise<void> | null = null
const listeners = new Set<() => void>()

function publish(next: PendingCheck[]): void {
  pending = next
  for (const listener of listeners) listener()
}

/** Reads the waiting inspections from the device once. */
export function loadOutbox(): Promise<void> {
  loaded ??= readAll<PendingCheck>(OUTBOX).then((stored) => {
    publish(stored.sort((a, b) => a.created_at.localeCompare(b.created_at)))
  })
  return loaded
}

/** Every waiting inspection on this device, oldest first. */
export const pendingChecks = (): PendingCheck[] => pending

/**
 * Keeps an inspection for later. Rejects when the device cannot store it,
 * because then it would be lost with the next reload.
 */
export async function queueCheck(check: PendingCheck): Promise<void> {
  await loadOutbox()
  if (!(await write(OUTBOX, check))) throw new Error('the inspection could not be stored on this device')
  publish([...pending.filter((p) => p.client_id !== check.client_id), check])
}

export async function dropPending(clientId: string): Promise<void> {
  await remove(OUTBOX, clientId)
  publish(pending.filter((p) => p.client_id !== clientId))
}

/** Marks an inspection the server turned down, so it is not sent again. */
export async function failPending(clientId: string, error: string): Promise<void> {
  const check = pending.find((p) => p.client_id === clientId)
  if (!check) return
  const failed = { ...check, error }
  await write(OUTBOX, failed)
  publish(pending.map((p) => (p.client_id === clientId ? failed : p)))
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The waiting inspections; re-renders when one is added, sent or dropped. */
export const usePendingChecks = (): PendingCheck[] =>
  useSyncExternalStore(subscribe, pendingChecks, pendingChecks)

/** The waiting inspections of one piece of gear that can still reach the server. */
const waitingFor = (organizationId: number, materialId: number): PendingCheck[] =>
  pending.filter(
    (p) => !p.error && p.organization_id === organizationId && p.material_id === materialId,
  )

/** The newest of the given inspections by the time they took place. */
const newest = (checks: PendingCheck[]): PendingCheck =>
  checks.reduce((a, b) => (toTimestamp(b.date) >= toTimestamp(a.date) ? b : a))

const toTimestamp = (date: string): number => new Date(date).getTime()

/**
 * A list row as it will look once the waiting inspections are on the server.
 * The organization is passed in because search results do not carry it.
 */
export function withPending<T extends MaterialSummary>(material: T, organizationId: number): T {
  const waiting = waitingFor(organizationId, material.id)
  if (waiting.length === 0) return material

  const latest = newest(waiting)
  const known = material.last_check_date ? toTimestamp(material.last_check_date) : -Infinity
  const isNewer = toTimestamp(latest.date) >= known
  return {
    ...material,
    last_check_date: isNewer ? new Date(latest.date).toISOString() : material.last_check_date,
    // A fresh passed inspection clears "overdue"; a discarded one ends the use.
    is_overdue: isNewer ? false : material.is_overdue,
    active: activeAfter(material.active, waiting),
  }
}

/** Whether the gear is in use once the waiting inspections are applied in order: a discard ends it, a repair restores it. */
function activeAfter(active: boolean, waiting: PendingCheck[]): boolean {
  const inOrder = [...waiting].sort((a, b) => toTimestamp(a.date) - toTimestamp(b.date))
  for (const check of inOrder) {
    if (check.result === 'Discarded') active = false
    else if (check.repair) active = true
  }
  return active
}

// The client ID behind each waiting inspection of a history, e.g. to find its photo.
const clientIds = new WeakMap<Check, string>()

/**
 * The client ID of an inspection: of a waiting one from detailWithPending, or
 * the one the server reports; undefined for inspections without one.
 */
export const pendingClientId = (check: Check): string | undefined => clientIds.get(check) ?? check.client_id

/** A piece of gear with its waiting inspections added to the history. */
export function detailWithPending(material: MaterialDetail, organizationId: number): MaterialDetail {
  const waiting = waitingFor(organizationId, material.id)
  if (waiting.length === 0) return material

  const checks: Check[] = waiting.map((p, index) => {
    const check: Check = {
      // Negative IDs never collide with the server's.
      id: -1 - index,
      date: new Date(p.date).toISOString(),
      result: p.result,
      id_material: p.material_id,
      organization_id: p.organization_id,
      checked_by_name: p.checked_by_name,
      note: p.note,
      repair: p.repair,
      ...(p.parts?.length
        ? {
            parts: p.parts.map((part) => part.name),
            replaced_parts: p.parts.map((part) => ({
              part_id: part.id,
              name: part.name,
              ...(part.production_date ? { production_date: part.production_date } : {}),
            })),
          }
        : {}),
      pending: true,
      client_id: p.client_id,
    }
    clientIds.set(check, p.client_id)
    return check
  })
  return { ...withPending(material, organizationId), checks: [...(material.checks ?? []), ...checks] }
}
