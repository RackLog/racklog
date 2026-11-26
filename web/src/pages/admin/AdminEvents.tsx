import { useCallback, useEffect, useState } from 'react'
import { explainAdminError, listEvents } from '../../adminApi'
import { formatDate } from '../../format'
import type { AdminAction, AdminEvent } from '../../types'
import { Button, Chip, Icon, List, ListItem, Notice, Skeleton, type IconName } from '../../ui'

const PAGE = 50

const ACTIONS: Record<AdminAction, { label: string; icon: IconName }> = {
  'user.rights': { label: 'Rechte geändert', icon: 'shield' },
  'user.disable': { label: 'Gesperrt', icon: 'block' },
  'user.enable': { label: 'Entsperrt', icon: 'check-circle' },
  'user.delete': { label: 'Nutzer gelöscht', icon: 'delete' },
  'user.logout': { label: 'Überall abgemeldet', icon: 'logout' },
  'user.password_link': { label: 'Passwort-Link erzeugt', icon: 'lock' },
  'platform_invitation.create': { label: 'Plattform-Einladung erzeugt', icon: 'mail' },
  'platform_invitation.revoke': { label: 'Plattform-Einladung zurückgezogen', icon: 'close' },
  'platform_invitation.redeem': { label: 'Plattform-Einladung eingelöst', icon: 'person-add' },
  'organization.delete': { label: 'Organisation gelöscht', icon: 'delete' },
  'organization.owner': { label: 'Inhaber gesetzt', icon: 'apartment' },
  'settings.update': { label: 'Einstellungen geändert', icon: 'settings' },
}

const time = (iso: string): string =>
  new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })

interface Filter {
  user_id?: number
  organization_id?: number
  label: string
}

/** What admins did, newest first, page by page. */
export function AdminEvents() {
  const [events, setEvents] = useState<AdminEvent[] | undefined>(undefined)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter | null>(null)

  const load = useCallback(
    async (before?: number) => {
      try {
        const page = await listEvents({
          user_id: filter?.user_id,
          organization_id: filter?.organization_id,
          limit: PAGE,
          before_id: before,
        })
        setEvents((old) => (before && old ? [...old, ...page] : page))
        setMore(page.length === PAGE)
        setError(null)
      } catch (err) {
        setError(explainAdminError(err, 'Das Protokoll konnte nicht geladen werden.'))
      } finally {
        setBusy(false)
      }
    },
    [filter],
  )

  useEffect(() => {
    let cancelled = false
    listEvents({ user_id: filter?.user_id, organization_id: filter?.organization_id, limit: PAGE })
      .then((page) => {
        if (cancelled) return
        setEvents(page)
        setMore(page.length === PAGE)
        setError(null)
      })
      .catch((err: unknown) => !cancelled && setError(explainAdminError(err, 'Das Protokoll konnte nicht geladen werden.')))
    return () => {
      cancelled = true
    }
  }, [filter])

  return (
    <>
      {filter && (
        <div className="admin-toolbar">
          <Chip variant="filter" selected label={filter.label} onClick={() => {
              setEvents(undefined)
              setFilter(null)
            }} />
        </div>
      )}
      {error && <Notice variant="error">{error}</Notice>}
      {events === undefined ? (
        !error && <Skeleton lines={6} />
      ) : events.length === 0 ? (
        <p className="admin-none">Noch keine Einträge.</p>
      ) : (
        <List>
          {events.map((e) => {
            const action = ACTIONS[e.action] ?? { label: e.action, icon: 'history' as const }
            const details = describe(e.details)
            return (
              <ListItem
                key={e.id}
                leading={
                  <span className="list-icon">
                    <Icon name={action.icon} size={20} />
                  </span>
                }
                title={`${action.label}${e.target_name ? `: ${e.target_name}` : ''}`}
                detail={
                  <>
                    {formatDate(e.created_at)} {time(e.created_at)} · {e.actor_name || 'System'}
                    {details && <span className="admin-event-details"> · {details}</span>}
                  </>
                }
                actions={
                  e.target_user_id || e.target_organization_id ? (
                    <Button
                      variant="text"
                      size="sm"
                      icon="filter"
                      onClick={() => {
                        setEvents(undefined)
                        setFilter(
                          e.target_user_id
                            ? { user_id: e.target_user_id, label: `Nur ${e.target_name}` }
                            : { organization_id: e.target_organization_id, label: `Nur ${e.target_name}` },
                        )
                      }}
                    >
                      Filtern
                    </Button>
                  ) : undefined
                }
              />
            )
          })}
        </List>
      )}
      {more && events && (
        <Button variant="tonal" busy={busy} onClick={() => {
            setBusy(true)
            void load(events[events.length - 1].id)
          }}>
          Ältere laden
        </Button>
      )}
    </>
  )
}

/** The details of an event as "key: value" pairs. */
function describe(details: Record<string, unknown> | null | undefined): string {
  if (!details) return ''
  return Object.entries(details)
    .map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`)
    .join(', ')
}
