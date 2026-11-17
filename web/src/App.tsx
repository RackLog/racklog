import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { logout, restoreSession, setSessionLostHandler } from './api'
import { Home } from './Home'
import { Login } from './Login'
import { match, useRoute } from './route'
import { ShellLoading } from './shell/AppRoutes'
import { SnackbarProvider } from './ui'

// The component gallery is for development and review only, so it is not
// part of the main bundle.
const Gallery = lazy(() => import('./pages/Gallery').then((m) => ({ default: m.Gallery })))

type Status = 'checking' | 'signedOut' | 'signedIn'

export default function App() {
  const [status, setStatus] = useState<Status>('checking')
  const route = useRoute()
  // The token of an invitation link like "#/einladung/3f9a…", or null.
  const invitation = match('/einladung/:token', route)?.token ?? null

  useEffect(() => {
    setSessionLostHandler(() => setStatus('signedOut'))
    restoreSession().then((ok) => setStatus(ok ? 'signedIn' : 'signedOut'))
    return () => setSessionLostHandler(null)
  }, [])

  const signOut = useCallback(async () => {
    await logout()
    setStatus('signedOut')
  }, [])

  let content
  if (route === '/_ui') {
    content = (
      <Suspense fallback={<ShellLoading />}>
        <Gallery />
      </Suspense>
    )
  } else if (status === 'checking') {
    content = <ShellLoading />
  } else if (status === 'signedOut') {
    content = <Login invitation={invitation} onLoggedIn={() => setStatus('signedIn')} />
  } else {
    content = <Home invitation={invitation} onLogout={signOut} />
  }

  return <SnackbarProvider>{content}</SnackbarProvider>
}
