// Working without a connection: the app opens, shows the gear stored on the
// device, keeps inspections and sends them once the server is back.

import { expect, test } from '@playwright/test'
import {
  createAccount,
  createGear,
  createType,
  deleteGear,
  gearList,
  gearPage,
  getGear,
  goOffline,
  recordCheck,
  signIn,
  storedGearCount,
  syncBar,
  waitUntilReadyForOffline,
  type Account,
  type Gear,
} from './helpers'

let account: Account
let opened: Gear
let unopened: Gear

test.beforeEach(async ({ page, request }) => {
  account = await createAccount(request)
  const type = await createType(request, account)
  opened = await createGear(request, account, type)
  unopened = await createGear(request, account, type)

  await signIn(page, account)
  await page.goto(gearPage(account, opened))
  await expect(page.getByRole('heading', { name: opened.tag })).toBeVisible()
  await page.goto(gearList(account))
  await expect(page.getByText(unopened.tag).first()).toBeVisible()
  await waitUntilReadyForOffline(page, account, 2)
})

test('opens without a connection and lists the stored gear', async ({ context, page }) => {
  await goOffline(context, page)

  await expect(page.getByText(opened.tag).first()).toBeVisible()
  await expect(page.getByText(unopened.tag).first()).toBeVisible()

  await test.step('search runs over the stored list', async () => {
    await page.getByLabel('Material suchen').fill(unopened.tag.slice(-8))
    await expect(page.getByText(unopened.tag).first()).toBeVisible()
    await expect(page.getByText(opened.tag)).toHaveCount(0)
  })

  await test.step('the search ignores case and separators, like the server', async () => {
    await page.getByLabel('Material suchen').fill(opened.tag.toLowerCase().replaceAll('-', '').slice(-9))
    await expect(page.getByText(opened.tag).first()).toBeVisible()
    await expect(page.getByText(unopened.tag)).toHaveCount(0)
  })

  await test.step('the overdue filter works on the device', async () => {
    await page.goto(`${gearList(account)}?ueberfaellig=1`)
    await expect(page.getByRole('button', { name: 'Überfällig' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(opened.tag).first()).toBeVisible()
    await expect(page.getByText(unopened.tag).first()).toBeVisible()
  })
})

test('gear opened before shows its history, gear never opened says what is missing', async ({ context, page }) => {
  await goOffline(context, page)

  await page.goto(gearPage(account, opened))
  await expect(page.getByText('1 Prüfung', { exact: true })).toBeVisible()
  await expect(page.getByText('Ohne Verbindung ist von diesem Material nur der Listeneintrag')).toHaveCount(0)

  await page.goto(gearPage(account, unopened))
  await expect(page.getByRole('heading', { name: unopened.tag })).toBeVisible()
  await expect(page.getByText('Ohne Verbindung ist von diesem Material nur der Listeneintrag')).toBeVisible()
})

test('an inspection recorded offline survives a reload and reaches the server once', async ({ context, page, request }) => {
  await goOffline(context, page)
  await page.goto(gearPage(account, unopened))

  const recordedAt = Date.now()
  await recordCheck(page, 'Bestanden')
  await expect(page.getByText('Noch nicht übertragen')).toBeVisible()
  await expect(syncBar(page)).toContainText('1 Prüfung wartet')
  // Counted in at once: the gear is no longer overdue.
  await expect(page.getByText('Einsatzbereit')).toBeVisible()
  expect((await getGear(request, account, unopened.id)).checks).toHaveLength(1)

  await page.reload()
  await expect(page.getByText('Noch nicht übertragen')).toBeVisible()

  await test.step('the waiting inspection is listed', async () => {
    await syncBar(page).getByRole('button', { name: 'Anzeigen' }).click()
    const dialog = page.getByRole('dialog', { name: 'Prüfungen auf diesem Gerät' })
    await expect(dialog.getByText(unopened.tag)).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Jetzt übertragen' })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Schließen' }).last().click()
  })

  await context.setOffline(false)
  await expect(syncBar(page)).toHaveCount(0, { timeout: 45_000 })
  await expect(page.getByText('Noch nicht übertragen')).toHaveCount(0)

  const { checks } = await getGear(request, account, unopened.id)
  expect(checks).toHaveLength(2)
  const newest = [...checks].sort((a, b) => b.date.localeCompare(a.date))[0]
  // The time of the inspection, not of the transfer.
  expect(Math.abs(new Date(newest.date).getTime() - recordedAt)).toBeLessThan(60_000)
  expect(newest.checked_by_name).toBe(account.name)
})

test('several inspections offline are all sent', async ({ context, page, request }) => {
  await goOffline(context, page)

  await page.goto(gearPage(account, opened))
  await recordCheck(page, 'Bestanden')
  await expect(syncBar(page)).toContainText('1 Prüfung wartet')
  await page.goto(gearPage(account, unopened))
  await recordCheck(page, 'Bestanden')
  await expect(syncBar(page)).toContainText('2 Prüfungen warten')

  await context.setOffline(false)
  await expect(syncBar(page)).toHaveCount(0, { timeout: 45_000 })
  expect((await getGear(request, account, opened.id)).checks).toHaveLength(2)
  expect((await getGear(request, account, unopened.id)).checks).toHaveLength(2)
})

test('gear discarded offline leaves the active list and is inactive after the sync', async ({ context, page, request }) => {
  await goOffline(context, page)
  await page.goto(gearPage(account, opened))
  await recordCheck(page, 'Ausgesondert')
  await expect(syncBar(page)).toContainText('1 Prüfung wartet')

  await page.goto(gearList(account))
  await expect(page.getByText(unopened.tag).first()).toBeVisible()
  await expect(page.getByText(opened.tag)).toHaveCount(0)
  expect((await getGear(request, account, opened.id)).active).toBe(true)

  await context.setOffline(false)
  await expect(syncBar(page)).toHaveCount(0, { timeout: 45_000 })
  const gear = await getGear(request, account, opened.id)
  expect(gear.active).toBe(false)
  expect(gear.checks.map((check) => check.result)).toContain('Discarded')
})

test('an inspection the server turns down is reported and can be dropped', async ({ context, page, request }) => {
  await goOffline(context, page)
  await page.goto(gearPage(account, unopened))
  await recordCheck(page, 'Bestanden')
  await expect(syncBar(page)).toContainText('1 Prüfung wartet')

  // Someone deletes the gear while this device is away.
  await deleteGear(request, account, unopened.id)

  await context.setOffline(false)
  await expect(syncBar(page)).toContainText('1 Prüfung wurde nicht übernommen', { timeout: 45_000 })

  await syncBar(page).getByRole('button', { name: 'Anzeigen' }).click()
  const dialog = page.getByRole('dialog', { name: 'Prüfungen auf diesem Gerät' })
  await expect(dialog.getByText('Das Material gibt es nicht mehr.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Verwerfen' }).click()
  await expect(dialog.getByText('Alle Prüfungen sind übertragen.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Schließen' }).last().click()
  await expect(syncBar(page)).toHaveCount(0)
})

test('a slow server: the inspection is kept, and stored once although both attempts arrive', async ({ page, request }) => {
  await page.goto(gearPage(account, opened))
  await expect(page.getByRole('heading', { name: opened.tag })).toBeVisible()

  // The first attempt reaches the server only after the app has given up
  // waiting (8 seconds) and kept the inspection for later.
  let delayed = 0
  await page.route('**/api/materials/*/checks', async (route) => {
    if (delayed++ === 0) await new Promise((resolve) => setTimeout(resolve, 10_000))
    await route.continue().catch(() => undefined)
  })

  await recordCheck(page, 'Bestanden')
  await expect(page.getByText('auf diesem Gerät gespeichert')).toBeVisible({ timeout: 15_000 })
  await expect(syncBar(page)).toHaveCount(0, { timeout: 45_000 })

  expect(delayed).toBeGreaterThanOrEqual(2)
  expect((await getGear(request, account, opened.id)).checks).toHaveLength(2)
})

test('online, an inspection goes straight to the server', async ({ page, request }) => {
  await page.goto(gearPage(account, opened))
  await recordCheck(page, 'Bestanden')
  await expect(page.getByText('Prüfung gespeichert')).toBeVisible()
  await expect(syncBar(page)).toHaveCount(0)
  expect((await getGear(request, account, opened.id)).checks).toHaveLength(2)
})

test('signing out removes the stored gear but keeps waiting inspections for the next sign-in', async ({ context, page, request }) => {
  await goOffline(context, page)
  await page.goto(gearPage(account, opened))
  await recordCheck(page, 'Bestanden')
  await expect(syncBar(page)).toContainText('1 Prüfung wartet')

  await page.getByRole('button', { name: `Konto von ${account.name}` }).click()
  await page.getByRole('menuitem', { name: 'Abmelden' }).click()
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible()
  expect(await storedGearCount(page, account.organization)).toBe(-1)
  expect((await getGear(request, account, opened.id)).checks).toHaveLength(1)

  await test.step('the old cookie does not sign the user back in', async () => {
    await context.setOffline(false)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible()
  })

  await signIn(page, account)
  await expect(syncBar(page)).toHaveCount(0, { timeout: 45_000 })
  await expect
    .poll(async () => (await getGear(request, account, opened.id)).checks.length, { timeout: 30_000 })
    .toBe(2)
})
