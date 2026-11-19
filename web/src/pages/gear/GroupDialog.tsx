import { materialName } from '../../format'
import type { CheckResult, MaterialType } from '../../types'
import { Button, Icon, Modal } from '../../ui'
import type { GroupMate } from './groupText'
import { GearLine, StateMark, StateWord } from './bits'
import { joinParts } from './joinParts'
import { gearStatus, stateLook, statusWord } from './status'
import { formatDay, pieces } from './util'

/** A piece in the group dialog; `done` marks one already processed in this session. */
export interface GroupDialogPiece {
  piece: Pick<GroupMate, 'id' | 'tag_id' | 'alt_name' | 'material_type_name' | 'active' | 'last_check_date' | 'is_overdue'>
  done?: boolean
}

export interface GroupDialogProps {
  result: CheckResult
  /** The piece that was scanned or opened. */
  scanned: GroupDialogPiece['piece']
  /** The other active pieces of its group. */
  mates: GroupDialogPiece[]
  groupName?: string
  types: MaterialType[] | null
  /** Scans that arrived meanwhile and wait for the answer. */
  waiting?: number
  busy?: boolean
  onOnly: () => void
  onAll: () => void
  /** Closes without recording anything. */
  onCancel: () => void
}

/**
 * Asks, every time, whether a result is for the scanned piece only or for
 * its whole group, and shows each piece so the inspector can tell what they
 * are signing off. There is no default.
 */
export function GroupDialog({
  result,
  scanned,
  mates,
  groupName,
  types,
  waiting = 0,
  busy = false,
  onOnly,
  onAll,
  onCancel,
}: GroupDialogProps) {
  const open = mates.filter((m) => !m.done)
  const total = open.length + 1
  const discard = result === 'Discarded'
  const title = discard
    ? `${total} verknüpfte Teile – alle aussondern?`
    : `${total} verknüpfte Teile – alle als Bestanden prüfen?`

  return (
    <Modal
      open
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button variant="tonal" onClick={onOnly} disabled={busy}>
            Nur dieses Teil
          </Button>
          <Button variant={discard ? 'error' : 'filled'} icon={discard ? 'cancel' : 'check'} onClick={onAll} busy={busy}>
            Alle {pieces(total)}
          </Button>
        </>
      }
    >
      <div className="stack group-dialog">
        {groupName && (
          <p className="group-dialog-name">
            <Icon name="link" size={18} />
            {groupName}
          </p>
        )}
        <ul className="gear-lines" aria-label="Teile der Gruppe">
          <Row piece={scanned} types={types} scanned />
          {mates.map((m) => (
            <Row key={m.piece.id} piece={m.piece} types={types} done={m.done} />
          ))}
        </ul>
        {discard && (
          <p className="group-dialog-warning">
            <Icon name="warning" size={18} filled />
            Wird deaktiviert; bei „Alle“ löst sich die Gruppe auf.
          </p>
        )}
        {waiting > 0 && (
          <p className="group-dialog-waiting" role="status">
            <Icon name="pending-actions" size={18} />
            {waiting === 1 ? '1 weiterer Scan wartet' : `${waiting} weitere Scans warten`}
          </p>
        )}
      </div>
    </Modal>
  )
}

interface RowProps {
  piece: GroupDialogPiece['piece']
  types: MaterialType[] | null
  scanned?: boolean
  done?: boolean
}

function Row({ piece, types, scanned = false, done = false }: RowProps) {
  const type = types?.find((t) => t.name === piece.material_type_name)
  const status = gearStatus(piece, type)
  return (
    <GearLine
      selected={scanned}
      mark={
        done ? (
          <Icon name="check" size={20} className="gear-mark gear-ink-neutral" />
        ) : (
          <StateMark state={status.state} />
        )
      }
      title={
        <>
          {materialName(piece)}
          {scanned && <span className="gear-flag">gescannt</span>}
        </>
      }
      sub={joinParts(
        done ? (
          <StateWord key="s" tone="neutral">
            Schon erledigt
          </StateWord>
        ) : (
          <StateWord key="s" tone={stateLook[status.state].tone}>
            {statusWord(status, Boolean(piece.last_check_date))}
          </StateWord>
        ),
        piece.material_type_name,
        piece.tag_id ? <span className="gear-mono">{piece.tag_id}</span> : 'ohne Tag',
        piece.last_check_date && formatDay(piece.last_check_date),
      )}
    />
  )
}
