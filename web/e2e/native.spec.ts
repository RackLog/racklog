// The parts of the web app that only run inside the native shell (/mobile).
// A real phone is not available here, so the page is told it runs in the
// Android shell: Capacitor decides that by the bridge object the shell
// injects. What the shell itself does (native HTTP, cookies, NFC) is not
// covered by these tests.

import { expect, test } from '@playwright/test'
import { createAccount, PASSWORD, type Account } from './helpers'

let account: Account

test.beforeEach(async ({ context, request }) => {
  account = await createAccount(request)
  await context.addInitScript(() => {
    ;(window as unknown as { androidBridge: unknown }).androidBridge = { postMessage: () => undefined }
  })
})

test('asks for the server first and signs in against it', async ({ page, baseURL }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Server wählen' })).toBeVisible()

  await test.step('an address without a RackLog server is refused', async () => {
    await page.getByLabel('Adresse des Servers').fill('127.0.0.1:9')
    await page.getByRole('button', { name: 'Verbinden' }).click()
    await expect(page.getByText('Unter dieser Adresse antwortet kein RackLog-Server')).toBeVisible()
  })

  await test.step('nonsense is refused without asking the network', async () => {
    await page.getByLabel('Adresse des Servers').fill('http://')
    await page.getByRole('button', { name: 'Verbinden' }).click()
    await expect(page.getByText('Das ist keine gültige Adresse.')).toBeVisible()
  })

  await test.step('the real server is accepted, with a trailing /api tidied away', async () => {
    await page.getByLabel('Adresse des Servers').fill(`${baseURL}/api/`)
    await page.getByRole('button', { name: 'Verbinden' }).click()
    await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible()
    await expect(page.getByText(`Server: ${baseURL!.replace('http://', '')}`)).toBeVisible()
  })

  await test.step('requests go to the chosen server', async () => {
    const login = page.waitForRequest((request) => request.url() === `${baseURL}/api/login`)
    await page.getByLabel('E-Mail-Adresse').fill(account.email)
    await page.getByLabel('Passwort').fill(PASSWORD)
    await page.getByRole('button', { name: 'Anmelden' }).click()
    await login
    await expect(page.locator('.app-main')).toBeVisible()
  })

  await test.step('the choice survives a restart', async () => {
    await page.reload()
    await expect(page.locator('.app-main')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Server wählen' })).toHaveCount(0)
  })
})

test('the server can be changed from the sign-in screen', async ({ page, baseURL }) => {
  await page.goto('/')
  await page.getByLabel('Adresse des Servers').fill(baseURL!)
  await page.getByRole('button', { name: 'Verbinden' }).click()
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible()

  await page.getByRole('button', { name: 'Ändern' }).click()
  await expect(page.getByRole('heading', { name: 'Server wählen' })).toBeVisible()
  await expect(page.getByLabel('Adresse des Servers')).toHaveValue(baseURL!)
  await page.getByRole('button', { name: 'Abbrechen' }).click()
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible()
})

test('the native app registers no service worker', async ({ page, baseURL }) => {
  await page.goto('/')
  await page.getByLabel('Adresse des Servers').fill(baseURL!)
  await page.getByRole('button', { name: 'Verbinden' }).click()
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible()
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0)
})
