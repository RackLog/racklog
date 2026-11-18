import type { CapacitorConfig } from '@capacitor/cli'

// The native shell carries the built web app (../web/dist) and shows it in a
// web view. Which RackLog server it talks to is the user's choice on first
// start (web/src/server.ts), so one app works for every installation.
const config: CapacitorConfig = {
  appId: 'org.racklog.app',
  appName: 'RackLog',
  webDir: '../web/dist',
  plugins: {
    // Sends the web app's fetch() calls through the phone's own HTTP stack.
    // The app is loaded from the device, not from the server, so the browser
    // would otherwise treat every API call as cross-origin and block it.
    CapacitorHttp: { enabled: true },
    // Keeps the refresh-token cookie of the server in the native cookie
    // store, where those requests find it.
    CapacitorCookies: { enabled: true },
  },
}

export default config
