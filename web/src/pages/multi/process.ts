// What one scan in the Multimodus does, by mode. Each call returns the log
// entry to show and the keys to remember as done, or, for gear with other
// active linked pieces, the question whether to include them. It never throws.

import {
  addMaterialToGroup,
  ApiError,
  bulkUpdateMaterials,
  createMaterial,
  createMaterialGroup,
  findMaterialByTag,
  getMaterial,
  newClientId,
  OfflineError,
  scanCheck,
  type ScanCheckAnswer,
  setMaterialActive,
} from '../../api'
import { formatMonth, materialName, today } from '../../format'
import { isOnline } from '../../offline/network'
import { dropPending, pendingChecks } from '../../offline/outbox'
import { parseProductCode } from '../../scanner/productCode'
import type { CheckResult, MaterialSummary, MaterialType } from '../../types'
import { loadGroupMates, recordChecks, targetOf, type RecordOutcome } from '../gear/groupCheck'
import { describeOutcome, recorded, type GroupMate } from '../gear/groupText'
import { invalidateGearList } from '../gear/listStore'
import {
  doneKey,
  doneTitle,
  formatAgo,
  hasUpdate,
  joinNames,
  recentlyDone,
  tagProblem,
  type LogEntry,
  type LogPiece,
  type UndoInfo,
  type UndoPiece,
} from './logic'
import type { MultiSettings } from './store'

export interface ScanContext {
  organizationId: number
  inspector: { id: number; name: string }
  settings: MultiSettings
  types: MaterialType[]
  done: Record<string, number>
  now: number
}

export interface Processed {
  kind: 'done'
  entry: LogEntry
  doneKeys: string[]
}

/** A piece of the group in the question, and whether it is done already. */
export interface MateChoice {
  mate: GroupMate
  /** Processed in this mode within the duplicate window. */
  done: boolean
}

/** A scanned piece with other active linked pieces: only this one, or all? */
export interface GroupQuestion {
  kind: 'ask'
  base: Base
  mode: 'pass' | 'discard'
  material: MaterialSummary
  mates: MateChoice[]
  groupName?: string
}

let counter = 0
const entryId = (now: number): string => `${now.toString(36)}-${(counter++).toString(36)}`

const pieceOf = (m: Pick<MaterialSummary, 'id' | 'tag_id' | 'alt_name' | 'material_type_name'>): LogPiece => ({
  id: m.id,
  name: materialName(m),
  tag: m.tag_id,
  type: m.material_type_name,
})

type Base = Pick<LogEntry, 'id' | 'at' | 'tag' | 'mode' | 'affected'>

const done = (entry: LogEntry, doneKeys: string[] = []): Processed => ({ kind: 'done', entry, doneKeys })

const fail = (base: Base, title: string, text = ''): Processed =>
  done({ ...base, status: 'error', title, text })

type Lookup =
  | { kind: 'found'; material: MaterialSummary; fromDevice: boolean }
  | { kind: 'missing'; fromDevice: boolean }
  | { kind: 'failed'; title: string; text: string }

/** Finds the gear with exactly this tag ID, online or in the copy on the device. */
async function lookup(tag: string): Promise<Lookup> {
  try {
    const material = await findMaterialByTag(tag)
    // Without a connection the answer came from the gear list on the device.
    const fromDevice = !isOnline()
    return material ? { kind: 'found', material, fromDevice } : { kind: 'missing', fromDevice }
  } catch (err) {
    if (err instanceof OfflineError) {
      return { kind: 'failed', title: 'Offline', text: 'Material nicht auf dem Gerät' }
    }
    return { kind: 'failed', title: 'Fehler', text: 'Suche fehlgeschlagen' }
  }
}

/** Processes one scanned or typed tag ID in the current mode. */
export async function processScan(rawTag: string, ctx: ScanContext): Promise<Processed | GroupQuestion> {
  const tag = rawTag.trim()
  const { settings, now } = ctx
  const mode = settings.mode
  const base: Base = { id: entryId(now), at: now, tag, mode, affected: 0 }

  const ago = recentlyDone(ctx.done, doneKey(mode, tag, settings.update), now)
  if (ago !== null) {
    return done({ ...base, status: 'warning', title: doneTitle[mode], text: formatAgo(ago) })
  }

  switch (mode) {
    case 'pass':
    case 'discard':
      return inspect(tag, mode, base, ctx)
    case 'create':
      return create(tag, base, ctx)
    case 'update':
      return update(tag, base, ctx)
  }
}

function notFound(base: Base, fromDevice: boolean): Processed {
  return done({
    ...base,
    status: 'error',
    title: 'Nicht gefunden',
    // Offline the list on the device may be older than the tag; creating needs the server.
    text: fromDevice ? 'nur auf dem Gerät gesucht' : '',
    action: fromDevice ? undefined : 'create',
  })
}

async function inspect(
  tag: string,
  mode: 'pass' | 'discard',
  base: Base,
  ctx: ScanContext,
): Promise<Processed | GroupQuestion> {
  const clientId = newClientId()
  const inactive = (material: MaterialSummary) =>
    done({
      ...base,
      status: 'warning',
      title: mode === 'pass' ? 'Inaktiv' : 'Schon inaktiv',
      text: '',
      material: pieceOf(material),
      action: 'open',
    })

  // One request finds the gear and records the inspection. Not while
  // inspections wait on this device: they change what the gear looks like
  // (discarded, already inspected), and only the way below knows them.
  let scanned: ScanCheckAnswer | null = null
  if (pendingChecks().length === 0) {
    try {
      scanned = await scanCheck(
        tag,
        { result: mode === 'pass' ? 'Passed' : 'Discarded', date: new Date(ctx.now).toISOString() },
        clientId,
      )
    } catch {
      // No answer, or one that settles nothing: the way below takes over. It
      // sends the same clientId, so nothing is stored twice.
      scanned = null
    }
  }
  if (scanned?.status === 'missing') return notFound(base, false)
  if (scanned?.status === 'inactive') return inactive(scanned.material)
  if (scanned?.status === 'recorded') {
    const target = { ...targetOf(scanned.material), clientId }
    return finish(scanned.material, [], mode, base, { saved: [target], queued: [], failed: [] }, '')
  }

  let material: MaterialSummary
  let linked: GroupMate[] | null | undefined
  if (scanned) {
    material = scanned.material
    linked = scanned.material.linked_materials
  } else {
    const found = await lookup(tag)
    if (found.kind === 'failed') return fail(base, found.title, found.text)
    if (found.kind === 'missing') return notFound(base, found.fromDevice)
    material = found.material
    if (!material.active) return inactive(material)
    if (material.group_id === undefined && !material.has_links) {
      return record(material, [], mode, base, ctx, '', undefined, clientId)
    }
  }

  let group: Awaited<ReturnType<typeof loadGroupMates>>
  try {
    group = await loadGroupMates(material, ctx.organizationId, linked)
  } catch {
    group = null
  }
  if (!group) return record(material, [], mode, base, ctx, 'Gruppe unbekannt (offline), nur dieses')

  const mates = group.mates.map((mate) => ({
    mate,
    done: mate.tag_id !== '' && recentlyDone(ctx.done, doneKey(mode, mate.tag_id), ctx.now) !== null,
  }))
  if (mates.length === 0) return record(material, [], mode, base, ctx, '')
  if (mates.every((m) => m.done)) {
    return record(material, [], mode, base, ctx, 'verknüpfte schon erledigt')
  }
  return { kind: 'ask', base, mode, material, mates, groupName: group.groupName }
}

/** Records the answer to a group question: only this piece, or the open rest of the group too. */
export function answerGroup(question: GroupQuestion, all: boolean, ctx: ScanContext): Promise<Processed> {
  const open = question.mates.filter((m) => !m.done).map((m) => m.mate)
  const { material, mode, base, groupName } = question
  if (all) return record(material, open, mode, base, ctx, '', groupName)
  const n = open.length
  return record(material, [], mode, base, ctx, `nur dieses, ${n} verknüpfte nicht ${mode === 'pass' ? 'geprüft' : 'ausgesondert'}`)
}

async function record(
  material: MaterialSummary,
  mates: GroupMate[],
  mode: 'pass' | 'discard',
  base: Base,
  ctx: ScanContext,
  note: string,
  groupName?: string,
  /** The ID a scan request may already have stored this piece's inspection under. */
  firstClientId?: string,
): Promise<Processed> {
  const result: CheckResult = mode === 'pass' ? 'Passed' : 'Discarded'
  const targets = [targetOf(material), ...mates.map(targetOf)]
  const outcome = await recordChecks(targets, result, new Date(ctx.now).toISOString(), {
    inspector: ctx.inspector,
    firstClientId,
  })
  return finish(material, mates, mode, base, outcome, note, groupName)
}

/** The log entry for what was recorded, and the keys to remember as done. */
function finish(
  material: MaterialSummary,
  mates: GroupMate[],
  mode: 'pass' | 'discard',
  base: Base,
  outcome: RecordOutcome,
  note: string,
  groupName?: string,
): Processed {
  const result: CheckResult = mode === 'pass' ? 'Passed' : 'Discarded'
  const count = recorded(outcome)
  if (count > 0) invalidateGearList()

  const saved = [...outcome.saved, ...outcome.queued]
  const others = mates.filter((m) => saved.some((t) => t.id === m.id))
  const parts: string[] = []
  if (others.length > 0) parts.push(`+${others.length} verknüpfte: ${joinNames(others.map((m) => materialName(m)))}`)
  if (outcome.failed.length > 0 || count === 0) parts.push(describeOutcome(outcome, result))
  // An inspection that only waits on this device is not confirmed: the server
  // may still turn it down. It must not look or sound like one that is stored.
  const waiting = outcome.queued.length
  const onlyWaiting = waiting > 0 && outcome.saved.length === 0
  if (waiting > 0 && outcome.failed.length === 0) {
    parts.push(
      onlyWaiting
        ? `${mode === 'pass' ? 'bestanden' : 'ausgesondert'}, nur auf diesem Gerät gespeichert`
        : `${waiting} davon nur auf diesem Gerät gespeichert`,
    )
  }
  if (note) parts.push(note)

  return done(
    {
      ...base,
      status: count === 0 ? 'error' : outcome.failed.length > 0 || waiting > 0 ? 'warning' : 'success',
      title:
        count === 0
          ? 'Nicht gespeichert'
          : onlyWaiting
            ? 'Nicht übertragen'
            : mode === 'pass'
              ? 'Bestanden'
              : 'Ausgesondert',
      text: parts.join(' · '),
      material: pieceOf(material),
      group: mates.map(pieceOf),
      affected: count,
      queued: outcome.queued.length > 0,
      action: count === 0 ? 'open' : undefined,
      undo:
        mode === 'discard' && count > 0
          ? {
              pieces: saved.map((t) => ({
                id: t.id,
                name: t.name,
                clientId: t.clientId,
                queued: outcome.queued.some((q) => q.clientId === t.clientId),
              })),
              groupName: others.length > 0 ? groupName : undefined,
              groupId: others.length === 0 ? material.group_id : undefined,
              state: 'ready',
            }
          : undefined,
    },
    saved.filter((t) => t.tag).map((t) => doneKey(mode, t.tag)),
  )
}

async function create(tag: string, base: Base, ctx: ScanContext): Promise<Processed> {
  const { createTypeId, createMonth } = ctx.settings
  const type = ctx.types.find((t) => t.id === createTypeId)
  if (!type) return fail(base, 'Kein Typ')
  const problem = tagProblem(tag)
  if (problem) return fail(base, 'Ungültig', problem)

  const found = await lookup(tag)
  if (found.kind === 'found') {
    return done({
      ...base,
      status: 'warning',
      title: 'Existiert',
      text: found.material.active ? '' : 'inaktiv',
      material: pieceOf(found.material),
      action: 'open',
    })
  }
  if (found.kind === 'failed' || found.fromDevice) return fail(base, 'Offline', 'Anlegen braucht den Server')

  // A manufacturer's code gives the serial number, and the month unless one is set.
  const fromCode = parseProductCode(tag)
  const serial = fromCode?.serial ?? ''
  const month = createMonth || (fromCode && fromCode.produced <= today().slice(0, 7) ? fromCode.produced : '')
  try {
    const created = await createMaterial({
      tag_id: tag,
      serial_number: serial || undefined,
      material_type_id: type.id,
      production_date: month || undefined,
      initial_check_result: 'Passed',
    })
    invalidateGearList()
    return done(
      {
        ...base,
        status: 'success',
        title: 'Angelegt',
        text: [type.name, serial && `SN ${serial}`, month && formatMonth(month), 'bestanden']
          .filter(Boolean)
          .join(' · '),
        material: pieceOf(created),
        affected: 1,
      },
      // A new piece comes with a passed inspection.
      [doneKey('create', tag), doneKey('pass', tag)],
    )
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      return done({ ...base, status: 'warning', title: 'Existiert', text: '' })
    }
    return err instanceof OfflineError ? fail(base, 'Offline', 'Anlegen braucht den Server') : fail(base, 'Nicht angelegt')
  }
}

/** "Typ → Seil · März 2024 · „Lager 2“". */
export function updateText(settings: MultiSettings, types: MaterialType[]): string {
  const { typeId, month, info } = settings.update
  return [
    typeId !== null && `Typ → ${types.find((t) => t.id === typeId)?.name ?? '?'}`,
    month && `Hergestellt → ${formatMonth(month)}`,
    info.trim() && `Notiz → „${info.trim()}“`,
  ]
    .filter(Boolean)
    .join(' · ')
}

async function update(tag: string, base: Base, ctx: ScanContext): Promise<Processed> {
  const fields = ctx.settings.update
  if (!hasUpdate(fields)) return fail(base, 'Nichts zu ändern')
  const found = await lookup(tag)
  if (found.kind === 'failed') return fail(base, found.title, found.text)
  if (found.kind === 'missing') return notFound(base, found.fromDevice)

  const material = found.material
  try {
    const count = await bulkUpdateMaterials({
      uuids: [material.uuid],
      material_type_id: fields.typeId ?? undefined,
      production_date: fields.month || undefined,
      info: fields.info.trim() || undefined,
    })
    if (count === 0) throw new Error('nothing updated')
    invalidateGearList()
    return done(
      {
        ...base,
        status: 'success',
        title: 'Geändert',
        text: updateText(ctx.settings, ctx.types),
        material: pieceOf(material),
        affected: 1,
      },
      [doneKey('update', tag, fields)],
    )
  } catch (err) {
    return done({
      ...base,
      status: 'error',
      title: err instanceof OfflineError ? 'Offline' : 'Nicht geändert',
      text: err instanceof OfflineError ? 'Ändern braucht den Server' : '',
      material: pieceOf(material),
      action: 'open',
    })
  }
}

export interface UndoResult {
  /** Pieces that are active again. */
  restored: UndoPiece[]
  /** Pieces whose discard could not be taken back. */
  failed: UndoPiece[]
  /** What happened, for the log. */
  text: string
}

/**
 * Takes back the discard of the given pieces. An inspection that still waits
 * on this device is simply dropped. One that reached the server is undone by
 * reactivating the piece, which also deletes its latest discard inspection.
 * If the pieces formed a group that the discards dissolved, it is formed
 * again under its old name.
 */
export async function undoDiscard(undo: UndoInfo): Promise<UndoResult> {
  const restored: UndoPiece[] = []
  const failed: UndoPiece[] = []
  const reactivated: UndoPiece[] = []
  let offline = false

  for (const piece of undo.pieces) {
    const waiting = pendingChecks().find((p) => p.client_id === piece.clientId)
    try {
      if (waiting) {
        await dropPending(piece.clientId)
      } else {
        await setMaterialActive(piece.id, true)
        reactivated.push(piece)
      }
      restored.push(piece)
    } catch (err) {
      if (err instanceof OfflineError) offline = true
      failed.push(piece)
    }
  }
  if (restored.length > 0) invalidateGearList()

  const parts: string[] = []
  if (restored.length > 0) parts.push(`wieder aktiv: ${joinNames(restored.map((p) => p.name))}`)
  if (failed.length > 0) {
    parts.push(
      `nicht rückgängig: ${joinNames(failed.map((p) => p.name))}${offline ? ' (offline)' : ''}`,
    )
  }

  if (undo.groupName && reactivated.length >= 2) {
    parts.push(await regroup(undo.groupName, reactivated))
  } else if (undo.groupId !== undefined && reactivated.length === 1) {
    // A single piece left its group when it was discarded; put it back.
    try {
      await addMaterialToGroup(reactivated[0].id, undo.groupId)
      parts.push('wieder in der Gruppe')
    } catch {
      parts.push('Gruppe nicht wiederhergestellt')
    }
  }
  return { restored, failed, text: parts.join(' · ') }
}

/** Forms the group again, unless a piece is already in one. */
async function regroup(name: string, pieces: UndoPiece[]): Promise<string> {
  try {
    const details = await Promise.all(pieces.map((p) => getMaterial(p.id)))
    if (details.some((d) => d.group_id !== undefined)) {
      return `Gruppe „${name}“ nicht neu gebildet (Teil schon in einer Gruppe)`
    }
    const group = await createMaterialGroup(name)
    for (const piece of pieces) await addMaterialToGroup(piece.id, group.id)
    return `Gruppe „${name}“ wieder verknüpft`
  } catch {
    return `Gruppe „${name}“ nicht neu gebildet`
  }
}
