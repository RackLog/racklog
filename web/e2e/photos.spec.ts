// A photo with an inspection: taken in the inspection sheet, shown in the
// history, and kept on the device until the inspection reached the server.

import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import {
  createAccount,
  createGear,
  createType,
  gearPage,
  goOffline,
  signIn,
  syncBar,
  waitUntilReadyForOffline,
  type Account,
  type Gear,
} from './helpers'

// A 2 x 2 orange PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGM4ISAARAwQCgAcTgOhuTk8aAAAAABJRU5ErkJggg==',
  'base64',
)

let account: Account
let gear: Gear

const photosOnServer = async (request: APIRequestContext): Promise<{ id: number; content_type: string }[]> => {
  const res = await request.get(`/api/materials/${gear.id}/photos`, {
    headers: { Authorization: `Bearer ${account.token}`, 'X-Organization-ID': String(account.organization) },
  })
  expect(res.ok()).toBeTruthy()
  return res.json()
}

async function inspectWithPhoto(page: Page, result: 'Bestanden' | 'Ausgesondert'): Promise<void> {
  await page.getByRole('button', { name: 'Prüfung erfassen' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Prüfung erfassen' })
  await dialog.getByRole('radio', { name: new RegExp(result) }).click()
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'schaden.png', mimeType: 'image/png', buffer: PNG })
  await expect(dialog.getByRole('button', { name: 'Foto der Prüfung ansehen' })).toBeVisible()
  await dialog.getByRole('button', { name: `${result} speichern` }).click()
}

test.beforeEach(async ({ page, request }) => {
  account = await createAccount(request)
  gear = await createGear(request, account, await createType(request, account))
  await signIn(page, account)
})

test('a photo is recorded with the inspection and opens large', async ({ page, request }) => {
  await page.goto(gearPage(account, gear))
  await inspectWithPhoto(page, 'Ausgesondert')

  const history = page.getByRole('list', { name: 'Prüfungen, neueste zuerst' })
  const thumb = history.getByRole('listitem').nth(0).getByRole('button', { name: /Foto der Prüfung vom/ })
  await expect(thumb).toBeVisible()
  await expect.poll(async () => (await photosOnServer(request)).length).toBe(1)
  // Scaled down on the device: always a JPEG.
  expect((await photosOnServer(request))[0].content_type).toBe('image/jpeg')

  await thumb.click()
  const viewer = page.getByRole('dialog', { name: /Foto der Prüfung vom/ })
  await expect(viewer.getByRole('img')).toBeVisible()

  await test.step('an inspector deletes it, the inspection stays', async () => {
    await viewer.getByRole('button', { name: 'Foto löschen' }).click()
    await page.getByRole('dialog', { name: 'Foto löschen?' }).getByRole('button', { name: 'Löschen' }).click()
    await expect(page.getByText('Foto gelöscht')).toBeVisible()
    await expect(thumb).toHaveCount(0)
    expect(await photosOnServer(request)).toHaveLength(0)
    await expect(history.getByRole('listitem')).toHaveCount(2)
  })
})

test('a repair still needs its note when it has a photo', async ({ page }) => {
  await page.goto(gearPage(account, gear))
  await page.getByRole('button', { name: 'Prüfung erfassen' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Prüfung erfassen' })
  await dialog.getByRole('radio', { name: 'Instand gesetzt' }).click()
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'teil.png', mimeType: 'image/png', buffer: PNG })
  await dialog.getByRole('button', { name: 'Instandsetzung speichern' }).click()
  await expect(dialog.getByText('Kurz festhalten, was instand gesetzt wurde')).toBeVisible()
})

test('a photo taken offline waits on the device and follows its inspection', async ({ context, page, request }) => {
  await page.goto(gearPage(account, gear))
  await expect(page.getByRole('heading', { name: gear.tag })).toBeVisible()
  await waitUntilReadyForOffline(page, account, 1)
  await goOffline(context, page)

  await inspectWithPhoto(page, 'Bestanden')
  const history = page.getByRole('list', { name: 'Prüfungen, neueste zuerst' })
  const waiting = history.getByRole('listitem').filter({ hasText: 'Noch nicht übertragen' })
  await expect(waiting.getByRole('button', { name: /Foto der Prüfung vom/ })).toBeVisible()

  // The photo survives a reload, like its inspection.
  await page.reload()
  await expect(waiting.getByRole('button', { name: /Foto der Prüfung vom/ })).toBeVisible()

  await context.setOffline(false)
  await expect(syncBar(page)).toHaveCount(0, { timeout: 45_000 })
  await expect.poll(async () => (await photosOnServer(request)).length, { timeout: 45_000 }).toBe(1)
  await expect(history.getByRole('listitem').nth(0).getByRole('button', { name: /Foto der Prüfung vom/ })).toBeVisible()
})
