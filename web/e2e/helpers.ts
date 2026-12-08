// Shared by the integration tests: a small API client to prepare data, and
// the steps every test takes in the browser.

import { expect, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test'

export const PASSWORD = 'E2e-Passwort-12345'

export interface Account {
  email: string
  name: string
  token: string
  organization: number
}

export interface Gear {
  id: number
  tag: string
}

let counter = 0

/**
 * A string no earlier test or run has used. The process ID tells parallel
 * workers apart, which may start counting in the same millisecond.
 */
export const unique = (prefix: string): string => `${prefix}-${Date.now()}-${process.pid}-${++counter}`

async function call<T>(
  request: APIRequestContext,
  method: string,
  path: string,
  account: Pick<Account, 'token' | 'organization'> | null,
  body?: unknown,
): Promise<T> {
  const send = () =>
    request.fetch(`/api${path}`, {
      method,
      headers: {
        ...(account ? { Authorization: `Bearer ${account.token}` } : {}),
        ...(account?.organization ? { 'X-Organization-ID': String(account.organization) } : {}),
      },
      data: body,
    })
  let response = await send()
  // The server limits how often an address may register or sign in per
  // minute, and every test registers an account: wait the limit out.
  for (let attempt = 0; response.status() === 429 && attempt < 8; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 10_000))
    response = await send()
  }
  const text = await response.text()
  if (!response.ok()) throw new Error(`${method} ${path}: ${response.status()} ${text}`)
  return (text ? JSON.parse(text) : undefined) as T
}

/** Registers a new user with an organization of their own. */
export async function createAccount(request: APIRequestContext): Promise<Account> {
  const email = `${unique('e2e')}@example.test`
  const name = 'Erika Prüferin'
  const { access_token: token } = await call<{ access_token: string }>(request, 'POST', '/register', null, {
    email,
    name,
    password: PASSWORD,
    organization_name: unique('Halle'),
  })
  const me = await call<{ organizations: { id: number }[] }>(request, 'GET', '/me', { token, organization: 0 })
  return { email, name, token, organization: me.organizations[0].id }
}

export async function createType(request: APIRequestContext, account: Account, name = unique('Typ')): Promise<number> {
  const type = await call<{ id: number }>(request, 'POST', '/material-types', account, {
    name,
    check_interval_days: 365,
  })
  return type.id
}

export async function createCollection(
  request: APIRequestContext,
  account: Account,
  name = unique('Sammlung'),
): Promise<number> {
  const collection = await call<{ id: number }>(request, 'POST', '/collections', account, { name })
  return collection.id
}

/**
 * A piece of gear whose only inspection is long ago, so it is overdue; with
 * `inspectedNow` its only inspection is from this moment.
 */
export async function createGear(
  request: APIRequestContext,
  account: Account,
  typeId: number,
  inspectedNow = false,
): Promise<Gear> {
  const tag = unique('TAG').toUpperCase()
  const gear = await call<{ id: number }>(request, 'POST', '/materials', account, {
    tag_id: tag,
    material_type_id: typeId,
    initial_check_date: inspectedNow ? undefined : '2025-01-10',
    initial_check_result: 'Passed',
  })
  return { id: gear.id, tag }
}

export interface ServerCheck {
  date: string
  result: 'Passed' | 'Discarded'
  checked_by_name?: string
  note?: string
  repair?: boolean
}

export interface ServerGear {
  active: boolean
  checks: ServerCheck[]
}

export const getGear = (request: APIRequestContext, account: Account, id: number): Promise<ServerGear> =>
  call<ServerGear>(request, 'GET', `/materials/${id}`, account)

export const deleteGear = (request: APIRequestContext, account: Account, id: number): Promise<void> =>
  call<void>(request, 'DELETE', `/materials/${id}`, account)

/** Signs in through the form and waits for the app. */
export async function signIn(page: Page, account: Account): Promise<void> {
  await page.goto('/')
  await page.getByLabel('E-Mail-Adresse').fill(account.email)
  await page.getByLabel('Passwort').fill(PASSWORD)
  // Signing in counts towards the same limit per minute as registering (see
  // call): when the server turns the form down, wait and send it again.
  const app = page.locator('.app-main')
  for (let attempt = 0; attempt < 6; attempt++) {
    await page.getByRole('button', { name: 'Anmelden' }).click()
    if (await app.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)) return
    await page.waitForTimeout(10_000)
  }
  await expect(app).toBeVisible()
}

export const gearList = (account: Account): string => `/#/o/${account.organization}/material`
export const gearPage = (account: Account, gear: Gear): string =>
  `/#/o/${account.organization}/material/${gear.id}`

/**
 * Waits until the device holds what it needs to work without a connection:
 * every file of the app, and the gear list of the organization.
 */
export async function waitUntilReadyForOffline(page: Page, account: Account, gearCount: number): Promise<void> {
  await page.evaluate(() => navigator.serviceWorker.ready)
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const cache = await caches.open('racklog-shell-v2')
          const { files } = (await (await fetch('/precache.json')).json()) as { files: string[] }
          const stored = new Set((await cache.keys()).map((request) => new URL(request.url).pathname))
          return files.filter((file) => !stored.has(file)).length
        }),
      { message: 'files of the app that are not on the device yet', timeout: 30_000 },
    )
    .toBe(0)
  await expect
    .poll(() => storedGearCount(page, account.organization), {
      message: 'gear on the device',
      timeout: 15_000,
    })
    .toBe(gearCount)
}

/** How many pieces of gear of the organization the device stores; -1 if none yet. */
export const storedGearCount = (page: Page, organization: number): Promise<number> =>
  page.evaluate(
    (id) =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open('racklog-offline')
        open.onerror = () => resolve(-1)
        open.onsuccess = () => {
          const db = open.result
          if (!db.objectStoreNames.contains('gear')) return resolve(-1)
          const get = db.transaction('gear').objectStore('gear').get(id)
          get.onsuccess = () => resolve((get.result as { items: unknown[] } | undefined)?.items.length ?? -1)
          get.onerror = () => resolve(-1)
        }
      }),
    organization,
  )

/** Opens the inspection sheet of the gear page that is showing and saves a result. */
export async function recordCheck(page: Page, result: 'Bestanden' | 'Ausgesondert'): Promise<void> {
  await page.getByRole('button', { name: 'Prüfung erfassen' }).first().click()
  await page.getByRole('radio', { name: new RegExp(result) }).click()
  await page.getByRole('button', { name: `${result} speichern` }).click()
}

/** The bar that reports the connection and waiting inspections. */
export const syncBar = (page: Page) => page.locator('.sync-status')

export async function goOffline(context: BrowserContext, page: Page): Promise<void> {
  await context.setOffline(true)
  await page.reload()
  await expect(syncBar(page)).toContainText('Keine Verbindung')
}
