import { useEffect, useState } from 'react'
import { logout, restoreSession, setSessionLostHandler } from './api'
import { Home } from './Home'
import { Login } from './Login'
import { useRoute } from './route'

type Status = 'checking' | 'signedOut' | 'signedIn'

/** The token of an invitation link like "#/einladung/3f9a…", or null. */
function invitationToken(route: string): string | null {
  return /^\/einladung\/([0-9a-f]+)$/.exec(route)?.[1] ?? null
}

export default function App() {
  const [status, setStatus] = useState<Status>('checking')
  const invitation = invitationToken(useRoute())

  useEffect(() => {
    setSessionLostHandler(() => setStatus('signedOut'))
    restoreSession().then((ok) => setStatus(ok ? 'signedIn' : 'signedOut'))
    return () => setSessionLostHandler(null)
  }, [])

  async function signOut() {
    await logout()
    setStatus('signedOut')
  }

  if (status === 'checking') return null
  if (status === 'signedOut') {
    return <Login invitation={invitation} onLoggedIn={() => setStatus('signedIn')} />
  }
  return <Home invitation={invitation} onLogout={signOut} />
}
