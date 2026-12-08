// Inspections of a whole group of linked gear. Each piece is recorded with
// addCheck, exactly like a single inspection, so every one of them gets its
// own client ID and goes through the offline queue when the server cannot be
// reached. The pure parts (who belongs to the group, what to tell the user)
// are in groupText.ts.

import { addCheck, getMaterial, OfflineError } from '../../api'
import { materialName } from '../../format'
import { loadGear } from '../../offline/gear'
import { pendingChecks, withPending } from '../../offline/outbox'
import type { CheckResult, MaterialSummary, MaterialTypePart } from '../../types'
import { activeMates, type GroupMate, type RecordOutcome, type RecordTarget } from './groupText'

export type { GroupMate, RecordOutcome, RecordTarget } from './groupText'

/** Whether an inspection that discards the piece still waits on this device. */
const discardWaiting = (organizationId: number, materialId: number): boolean =>
  pendingChecks().some(
    (p) =>
      !p.error &&
      p.organization_id === organizationId &&
      p.material_id === materialId &&
      p.result === 'Discarded',
  )

/**
 * The other active pieces of the group of `material`, or null when that
 * cannot be told (no connection and nothing stored). `linked` are the linked
 * pieces if they are already known, e.g. from the detail page.
 */
export async function loadGroupMates(
  material: Pick<MaterialSummary, 'id' | 'group_id' | 'has_links'>,
  organizationId: number,
  linked?: GroupMate[] | null,
): Promise<{ mates: GroupMate[]; groupName?: string; fromDevice: boolean } | null> {
  if (material.group_id === undefined && !material.has_links) return { mates: [], fromDevice: false }

  let known = linked
  let groupName: string | undefined
  let fromDevice = false
  if (known === undefined) {
    try {
      const detail = await getMaterial(material.id)
      known = detail.linked_materials
      groupName = detail.linked_materials?.find((l) => l.group_name)?.group_name
      fromDevice = Boolean(detail.history_missing)
    } catch (err) {
      if (!(err instanceof OfflineError)) throw err
      known = null
    }
  } else {
    groupName = (linked ?? []).find((l) => l.group_name)?.group_name
  }

  if (known) {
    return {
      mates: activeMates(known, material.id).filter((m) => !discardWaiting(organizationId, m.id)),
      groupName,
      fromDevice,
    }
  }

  // Without a connection, the stored gear list still knows the group of each piece.
  if (material.group_id === undefined) return null
  const snapshot = await loadGear(organizationId)
  if (!snapshot) return null
  const rows = snapshot.items
    .filter((m) => m.group_id === material.group_id)
    .map((m) => withPending(m, organizationId))
  return { mates: activeMates(rows, material.id), fromDevice: true }
}

export interface RecordContext {
  inspector: { id: number; name: string }
  /**
   * The ID of the inspection of the first piece, when an earlier request may
   * already have stored it under that ID (see scanCheck in api.ts).
   */
  firstClientId?: string
  /** What the inspector wrote down, stored with every piece. */
  note?: string
  /** Records a repair, see CheckInput. */
  repair?: boolean
  /** Spare parts replaced in the repair, see CheckInput. */
  parts?: MaterialTypePart[]
  /** Called before each piece with how many are done and how many there are. */
  onProgress?: (done: number, total: number) => void
}

/**
 * Records the same result at the same moment for every target, one after
 * another. A failure of one piece does not stop the others; the outcome says
 * exactly which ones were saved, kept on the device, or failed.
 */
export async function recordChecks(
  targets: RecordTarget[],
  result: CheckResult,
  /** ISO timestamp or "YYYY-MM-DD"; undefined for the current time of each request. */
  date: string | undefined,
  context: RecordContext,
): Promise<RecordOutcome> {
  const outcome: RecordOutcome = { saved: [], queued: [], failed: [] }
  for (const [index, target] of targets.entries()) {
    context.onProgress?.(index, targets.length)
    try {
      const { queued, clientId } = await addCheck(
        target.id,
        {
          result,
          date,
          note: context.note,
          repair: context.repair,
          parts: context.parts,
          client_id: index === 0 ? context.firstClientId : undefined,
        },
        { materialName: target.name, inspector: context.inspector },
      )
      ;(queued ? outcome.queued : outcome.saved).push({ ...target, clientId })
    } catch (err) {
      outcome.failed.push({ ...target, reason: err instanceof Error ? err.message : String(err) })
    }
  }
  return outcome
}

/** The target of an inspection for a piece of gear. */
export const targetOf = (
  m: Pick<MaterialSummary, 'id' | 'tag_id' | 'alt_name' | 'material_type_name'>,
): RecordTarget => ({ id: m.id, name: materialName(m), tag: m.tag_id })
