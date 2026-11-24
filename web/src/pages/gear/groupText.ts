// The pure part of inspecting a group of linked gear: who is in it and how
// the outcome is put into words. Only type imports, so it runs on its own.

import type { CheckResult } from '../../types'

/** A linked piece of gear, as the detail page or the stored gear list knows it. */
export interface GroupMate {
  id: number
  uuid: string
  tag_id: string
  alt_name: string
  material_type_name: string
  active: boolean
  last_check_date?: string
  is_overdue: boolean
  group_name?: string
}

/** A piece of gear an inspection is recorded for. */
export interface RecordTarget {
  id: number
  name: string
  /** Empty for gear without a tag. */
  tag: string
}

export interface RecordOutcome {
  /** On the server. */
  saved: (RecordTarget & { clientId: string })[]
  /** Kept on this device until the server can be reached. */
  queued: (RecordTarget & { clientId: string })[]
  failed: (RecordTarget & { reason: string })[]
}

/** The active pieces of a group except `selfId`, each once, in a stable order. */
export function activeMates<T extends Pick<GroupMate, 'id' | 'active' | 'tag_id'>>(
  members: T[],
  selfId: number,
): T[] {
  const seen = new Set<number>([selfId])
  const mates: T[] = []
  for (const member of members) {
    if (!member.active || seen.has(member.id)) continue
    seen.add(member.id)
    mates.push(member)
  }
  return mates.sort((a, b) => a.tag_id.localeCompare(b.tag_id) || a.id - b.id)
}

/** Whether nothing failed. */
export const complete = (outcome: RecordOutcome): boolean => outcome.failed.length === 0

/** How many pieces have their inspection, on the server or on the device. */
export const recorded = (outcome: RecordOutcome): number =>
  outcome.saved.length + outcome.queued.length

const total = (outcome: RecordOutcome): number => recorded(outcome) + outcome.failed.length

const names = (targets: RecordTarget[]): string => targets.map((t) => t.name).join(', ')

/** "1 Teil", "3 Teile". */
const pieces = (count: number): string => `${count} ${count === 1 ? 'Teil' : 'Teile'}`

/**
 * The outcome in one or two sentences that never claim more than happened,
 * e.g. "3 von 4 gespeichert, 1 fehlgeschlagen: HMS 2."
 */
export function describeOutcome(outcome: RecordOutcome, result: CheckResult, repair = false): string {
  const all = total(outcome)
  const done = recorded(outcome)
  const verb = repair ? 'instand gesetzt' : result === 'Passed' ? 'bestanden' : 'ausgesondert'
  const parts: string[] = []

  if (outcome.failed.length === 0) {
    if (outcome.queued.length === 0) {
      parts.push(all === 1 ? `Gespeichert: ${verb}.` : `Alle ${pieces(all)} gespeichert: ${verb}.`)
    } else if (outcome.saved.length === 0) {
      parts.push(
        `${all === 1 ? 'Auf diesem Gerät gespeichert' : `Alle ${pieces(all)} auf diesem Gerät gespeichert`}: ${verb}. Wird übertragen, sobald der Server erreichbar ist.`,
      )
    } else {
      parts.push(
        `Alle ${pieces(all)} erfasst: ${verb}. ${outcome.saved.length} auf dem Server, ${outcome.queued.length} warten auf diesem Gerät.`,
      )
    }
    return parts.join(' ')
  }

  if (done === 0) {
    parts.push(
      all === 1
        ? 'Nicht gespeichert.'
        : `Nichts gespeichert, alle ${all} fehlgeschlagen: ${names(outcome.failed)}.`,
    )
    return parts.join(' ')
  }

  parts.push(
    `${done} von ${all} gespeichert, ${outcome.failed.length} fehlgeschlagen: ${names(outcome.failed)}.`,
  )
  if (outcome.queued.length > 0) {
    parts.push(`Davon ${outcome.queued.length} auf diesem Gerät, sie werden später übertragen.`)
  }
  return parts.join(' ')
}
