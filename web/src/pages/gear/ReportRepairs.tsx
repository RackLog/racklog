import { Fragment } from 'react'
import { formatDate } from '../../format'
import { link } from '../../route'
import { useSession } from '../../session'
import type { RepairCount } from '../../types'
import { Icon } from '../../ui'
import { GearLine, StateWord } from './bits'
import { joinParts } from './joinParts'
import './reportRepairs.css'

/** The gear of a type in the range, as the table by type counts it. */
export interface RepairTypeRow {
  id: number
  passed: number
  discarded: number
  open: number
}

const STANDOUT_RULE =
  'Auffällig: mindestens 2 Instandsetzungen und mindestens doppelt so viele wie im Schnitt der Geräte dieses Typs im Zeitraum.'

const repairWord = (n: number): string => `${n} ${n === 1 ? 'Instandsetzung' : 'Instandsetzungen'}`

interface RepairGroup {
  id: number
  name: string
  gear: RepairCount[]
  total: number
  /** All gear of the type in the range; null without its table row. */
  of: number | null
}

/** "5 Instandsetzungen an 3 von 12 Geräten". */
function groupLine(group: RepairGroup): string {
  const repaired = group.gear.length
  if (group.of === null) return `${repairWord(group.total)} an ${repaired} ${repaired === 1 ? 'Gerät' : 'Geräten'}`
  return `${repairWord(group.total)} an ${repaired} von ${group.of} ${group.of === 1 ? 'Gerät' : 'Geräten'}`
}

/**
 * The gear repaired in the range by material type: how often, when last and
 * which parts. A piece with far more repairs than the others of its type is
 * marked. The repairs come already narrowed to the chosen types.
 */
export function ReportRepairs({ repairs, rows }: { repairs: RepairCount[]; rows: RepairTypeRow[] }) {
  const { path } = useSession()
  const byType = new Map<number, RepairGroup>()
  for (const r of repairs) {
    let group = byType.get(r.material_type_id)
    if (!group) {
      const row = rows.find((t) => t.id === r.material_type_id)
      group = {
        id: r.material_type_id,
        name: r.material_type,
        gear: [],
        total: 0,
        of: row ? row.passed + row.discarded + row.open : null,
      }
      byType.set(r.material_type_id, group)
    }
    // The server sends them most repaired first; that order stays.
    group.gear.push(r)
    group.total += r.count
  }
  const groups = [...byType.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'))
  const total = repairs.reduce((n, r) => n + r.count, 0)

  return (
    <section className="gear-section" aria-labelledby="report-repairs-title">
      <h2 id="report-repairs-title" className="gear-section-title">
        Instandsetzungen
        <span className="gear-section-count">{total}</span>
        <span className="gear-info" title={STANDOUT_RULE}>
          <Icon name="info" size={18} label={STANDOUT_RULE} />
        </span>
      </h2>
      {groups.length === 0 ? (
        <p className="report-done">Keine Instandsetzungen im Zeitraum.</p>
      ) : (
        groups.map((group) => {
          // Twice the average of the type, and at least two; never without the type's count.
          const standout = (count: number) =>
            group.of !== null && group.of > 0 && count >= 2 && count * group.of >= 2 * group.total
          const titleId = `report-repairs-type-${group.id}`
          return (
            <div key={group.id} className="report-repairs-group">
              <h3 id={titleId} className="report-repairs-type">
                <span className="report-repairs-name">{group.name}</span>
                <span className="report-repairs-sum">{groupLine(group)}</span>
              </h3>
              <ul className="gear-lines report-repairs-lines" aria-label={`Instandsetzungen ${group.name}`}>
                {group.gear.map((r) => {
                  const marked = standout(r.count)
                  return (
                    <GearLine
                      key={r.material_id}
                      href={link(path(`/material/${r.material_id}`))}
                      mark={
                        <Icon
                          name="build"
                          size={20}
                          filled
                          className={`gear-mark gear-ink-${marked ? 'warning' : 'neutral'}`}
                        />
                      }
                      title={r.alt_name || <span className={r.tag_id ? 'gear-mono' : undefined}>{r.tag_id || 'Ohne Tag'}</span>}
                      sub={joinParts(
                        marked ? (
                          <StateWord key="s" tone="warning">
                            Auffällig
                          </StateWord>
                        ) : null,
                        repairWord(r.count),
                        <span key="last">
                          zuletzt <time dateTime={r.last_date}>{formatDate(r.last_date)}</time>
                        </span>,
                        r.alt_name && r.tag_id ? (
                          <span key="tag" className="gear-mono">
                            {r.tag_id}
                          </span>
                        ) : null,
                        r.active ? null : 'ausgesondert',
                      )}
                      note={
                        r.parts.length > 0
                          ? r.parts.map((p, i) => (
                              <Fragment key={p.name}>
                                {i > 0 && ', '}
                                {p.name} <span className="report-repairs-times">{p.count}-mal</span>
                              </Fragment>
                            ))
                          : undefined
                      }
                    />
                  )
                })}
              </ul>
            </div>
          )
        })
      )}
    </section>
  )
}
