import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { forgetSession, logout, restoreSession, setSessionLostHandler } from './api'
import { Home } from './Home'
import { Imprint } from './landing/Imprint'
import { Login } from './Login'
import { PasswordReset } from './PasswordReset'
import { match, navigate, useRoute } from './route'
import { needsServer, serverUrl, setServerUrl } from './server'
import { ServerSetup } from './ServerSetup'
import { ShellLoading } from './shell/AppRoutes'
import { SignOffPage } from './signoff/SignOffPage'
import { SnackbarProvider } from './ui'

// The component gallery is for development and review only, so it is not
// part of the main bundle.
const Gallery = lazy(() => import('./pages/Gallery').then((m) => ({ default: m.Gallery })))

// 'server': the native app does not know yet which server to talk to.
type Status = 'server' | 'checking' | 'signedOut' | 'signedIn'

export default function App() {
  const [status, setStatus] = useState<Status>(needsServer() ? 'server' : 'checking')
  const route = useRoute()
  // The token of an invitation link like "#/einladung/3f9a…", or null.
  const invitation = match('/einladung/:token', route)?.token ?? null
  // A platform invitation from the admin area, "#/plattform-einladung/…".
  const platformInvitation = match('/plattform-einladung/:token', route)?.token ?? null
  // A one-time link to set a new password, "#/passwort/…".
  const passwordToken = match('/passwort/:token', route)?.token ?? null
  // A sign-off link for an external inspector, "#/abnahme/…". It needs no
  // account, so it shows whether signed in or not.
  const signOffToken = match('/abnahme/:token', route)?.token ?? null

  useEffect(() => {
    setSessionLostHandler(() => setStatus('signedOut'))
    if (!needsServer()) restoreSession().then((ok) => setStatus(ok ? 'signedIn' : 'signedOut'))
    return () => setSessionLostHandler(null)
  }, [])

  /** The native app was pointed at a server: forget the old one's session and data. */
  const chooseServer = useCallback(async (url: string) => {
    if (url !== serverUrl()) await forgetSession()
    setServerUrl(url)
    setStatus('checking')
    setStatus((await restoreSession()) ? 'signedIn' : 'signedOut')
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
  } else if (status === 'server') {
    content = (
      <ServerSetup
        onChosen={(url) => void chooseServer(url)}
        onCancel={needsServer() ? undefined : () => setStatus('signedOut')}
      />
    )
  } else if (route === '/impressum') {
    content = <Imprint onDone={() => navigate('/')} />
  } else if (signOffToken) {
    content = <SignOffPage token={signOffToken} />
  } else if (passwordToken) {
    content = <PasswordReset token={passwordToken} onDone={() => navigate('/', { replace: true })} />
  } else if (status === 'checking') {
    content = <ShellLoading />
  } else if (status === 'signedOut') {
    content = (
      <Login
        invitation={invitation}
        platformInvitation={platformInvitation}
        onLoggedIn={() => setStatus('signedIn')}
        onChangeServer={() => setStatus('server')}
      />
    )
  } else {
    content = <Home invitation={invitation} platformInvitation={platformInvitation} onLogout={signOut} />
  }

  return <SnackbarProvider>{content}</SnackbarProvider>
}
