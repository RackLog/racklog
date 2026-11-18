import { useEffect, useMemo } from 'react'
import { setStoredDataOwner } from './api'
import { startSync } from './offline/sync'
import { AppRoutes, ShellLoading } from './shell/AppRoutes'
import { useMe } from './shell/useMe'
import { AccountProvider, type Account } from './session'
import { Button, EmptyState } from './ui'

export interface HomeProps {
  /** Token of an invitation link the user arrived with, or null. */
  invitation: string | null
  onLogout: () => void
}

/** Everything behind the login: loads the user, then the shell and the pages. */
export function Home({ invitation, onLogout }: HomeProps) {
  const { me, failed, reload, retry } = useMe()

  const account = useMemo<Account | null>(
    () => (me ? { me, reload, signOut: onLogout } : null),
    [me, reload, onLogout],
  )

  const userId = me?.user.id
  useEffect(() => {
    if (userId === undefined) return
    let stop: (() => void) | undefined
    let cancelled = false
    // Data stored for another user goes first, then this user's waiting
    // inspections are sent.
    void setStoredDataOwner(userId).then(() => {
      if (!cancelled) stop = startSync(userId)
    })
    return () => {
      cancelled = true
      stop?.()
    }
  }, [userId])

  if (failed) {
    return (
      <main className="app-loading">
        <EmptyState
          icon="error"
          title="Deine Daten konnten nicht geladen werden"
          action={
            <div className="actions">
              <Button icon="refresh" onClick={retry}>
                Erneut versuchen
              </Button>
              <Button variant="text" icon="logout" onClick={onLogout}>
                Abmelden
              </Button>
            </div>
          }
        >
          <p>
            Vielleicht ist der Server gerade nicht erreichbar. Ohne Verbindung öffnet sich RackLog nur
            auf Geräten, auf denen du schon einmal angemeldet warst.
          </p>
        </EmptyState>
      </main>
    )
  }

  if (!account) return <ShellLoading />

  return (
    <AccountProvider value={account}>
      <AppRoutes invitation={invitation} />
    </AccountProvider>
  )
}
