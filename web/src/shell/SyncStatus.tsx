import { useState } from 'react'
import { checkResultLabel, formatDate } from '../format'
import { useOnline } from '../offline/network'
import { dropPending, usePendingChecks, type PendingCheck } from '../offline/outbox'
import { syncNow, useSyncing } from '../offline/sync'
import { useAccount } from '../session'
import { Button, Icon, List, ListItem, Modal, Notice, type IconName } from '../ui'

const count = (n: number): string => (n === 1 ? '1 Prüfung' : `${n} Prüfungen`)

/**
 * Tells the user when they work without a connection and how many of their
 * inspections still wait on this device. Hidden while everything is on the
 * server.
 */
export function SyncStatus() {
  const { me } = useAccount()
  const online = useOnline()
  const syncing = useSyncing()
  const mine = usePendingChecks().filter((check) => check.user_id === me.user.id)
  const [open, setOpen] = useState(false)

  const waiting = mine.filter((check) => !check.error)
  const refused = mine.filter((check) => check.error)
  // The dialog outlives the bar: dropping the last inspection in it must not
  // close it under the user's finger.
  const dialog = open && (
    <PendingDialog
      waiting={waiting}
      refused={refused}
      online={online}
      syncing={syncing}
      onClose={() => setOpen(false)}
    />
  )
  if (online && mine.length === 0) return dialog || null

  let icon: IconName = 'cloud-off'
  let tone = 'is-offline'
  let text: string
  if (refused.length > 0) {
    icon = 'warning'
    tone = 'is-refused'
    text = `${count(refused.length)} ${refused.length === 1 ? 'wurde' : 'wurden'} nicht übernommen.`
    if (waiting.length > 0) text += ` ${count(waiting.length)} ${waiting.length === 1 ? 'wartet' : 'warten'} noch.`
  } else if (!online) {
    text =
      waiting.length > 0
        ? `Keine Verbindung. ${count(waiting.length)} ${waiting.length === 1 ? 'wartet' : 'warten'} auf diesem Gerät.`
        : 'Keine Verbindung. Du siehst den zuletzt geladenen Stand und kannst weiter prüfen.'
  } else {
    icon = 'cloud-upload'
    tone = 'is-waiting'
    text = syncing
      ? `${count(waiting.length)} ${waiting.length === 1 ? 'wird' : 'werden'} übertragen …`
      : `${count(waiting.length)} ${waiting.length === 1 ? 'wartet' : 'warten'} auf die Übertragung.`
  }

  return (
    <>
      <div className={`sync-status ${tone}`} role="status">
        <Icon name={icon} size={20} className="sync-status-icon" />
        <span className="sync-status-text">{text}</span>
        {mine.length > 0 && (
          <Button variant="text" size="sm" onClick={() => setOpen(true)}>
            Anzeigen
          </Button>
        )}
      </div>
      {dialog}
    </>
  )
}

interface PendingDialogProps {
  waiting: PendingCheck[]
  refused: PendingCheck[]
  online: boolean
  syncing: boolean
  onClose: () => void
}

function PendingDialog({ waiting, refused, online, syncing, onClose }: PendingDialogProps) {
  const row = (check: PendingCheck) => (
    <ListItem
      key={check.client_id}
      title={check.material_name}
      detail={`${checkResultLabel[check.result]} · ${formatDate(check.date)}${check.error ? ` · ${check.error}` : ''}`}
      actions={
        check.error ? (
          <Button variant="text" size="sm" onClick={() => void dropPending(check.client_id)}>
            Verwerfen
          </Button>
        ) : undefined
      }
    />
  )

  return (
    <Modal
      open
      title="Prüfungen auf diesem Gerät"
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose}>
            Schließen
          </Button>
          {waiting.length > 0 && (
            <Button icon="cloud-upload" busy={syncing} disabled={!online} onClick={() => void syncNow()}>
              Jetzt übertragen
            </Button>
          )}
        </>
      }
    >
      <div className="stack">
        {refused.length > 0 && (
          <>
            <Notice variant="warning">
              Diese Prüfungen hat der Server nicht übernommen. Erfasse sie bei Bedarf neu und verwirf
              sie hier.
            </Notice>
            <List>{refused.map(row)}</List>
          </>
        )}
        {waiting.length > 0 && (
          <>
            <p className="muted">
              {online
                ? 'Diese Prüfungen werden von selbst übertragen.'
                : 'Diese Prüfungen werden übertragen, sobald der Server wieder erreichbar ist. Bis dahin bleiben sie auf diesem Gerät gespeichert.'}
            </p>
            <List>{waiting.map(row)}</List>
          </>
        )}
        {waiting.length === 0 && refused.length === 0 && (
          <p className="muted">Alle Prüfungen sind übertragen.</p>
        )}
      </div>
    </Modal>
  )
}
