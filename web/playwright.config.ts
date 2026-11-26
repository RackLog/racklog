import { defineConfig, devices } from '@playwright/test'

// Integration tests: a real browser against the real server and a real
// PostgreSQL database. Playwright starts the Go server itself, serving the
// built web app, on a port of its own.
//
//   TEST_DATABASE_URL="host=127.0.0.1 port=55432 user=postgres password=test dbname=racklog_test sslmode=disable" npm run e2e
//
// The database is the same kind the API tests use. The tests register users
// and organizations of their own, so they do not disturb other data in it.

const PORT = Number(process.env.RACKLOG_E2E_PORT ?? 18081)
const database = process.env.TEST_DATABASE_URL

if (!database) {
  throw new Error('TEST_DATABASE_URL is not set. See the comment in playwright.config.ts.')
}

export default defineConfig({
  testDir: './e2e',
  // Tests share one server and take the browser offline; one at a time keeps
  // their waiting inspections apart.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    // 127.0.0.1 counts as a secure context, which the service worker needs.
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'de-DE',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'go run .',
    cwd: '../backend',
    url: `http://127.0.0.1:${PORT}/api/config`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PORT: String(PORT),
      DB_DRIVER: 'postgres',
      DB_SOURCE: database,
      JWT_SECRET: 'e2e-secret-with-at-least-32-characters',
      ALLOW_REGISTRATION: 'true',
      // The tests register many accounts from one address.
      RATE_LIMITS: 'off',
      FRONTEND_DIR: '../web/dist',
      EXPORT_DIR: '../web/test-results/export',
      IMPORT_DIR: '../web/test-results/input',
    },
  },
})
