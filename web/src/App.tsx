import { useEffect, useState } from 'react'
import { logout, restoreSession, setSessionLostHandler } from './api'
import { Home } from './Home'
import { Login } from './Login'

type Session = 'checking' | 'signedOut' | 'signedIn'

export default function App() {
  const [session, setSession] = useState<Session>('checking')

  useEffect(() => {
    setSessionLostHandler(() => setSession('signedOut'))
    restoreSession().then((ok) => setSession(ok ? 'signedIn' : 'signedOut'))
    return () => setSessionLostHandler(null)
  }, [])

  async function signOut() {
    await logout()
    setSession('signedOut')
  }

  if (session === 'checking') return null
  if (session === 'signedOut') return <Login onLoggedIn={() => setSession('signedIn')} />
  return <Home onLogout={signOut} />
}
