// A repair: a passed inspection with a note that puts gear back into use
// and keeps the inspection that discarded it.

import { expect, test } from '@playwright/test'
import {
  createAccount,
  createGear,
  createType,
  gearPage,
  getGear,
  goOffline,
  recordCheck,
  signIn,
  syncBar,
  waitUntilReadyForOffline,
  type Account,
  type Gear,
} from './helpers'

let account: Account
let gear: Gear

test.beforeEach(async ({ page, request }) => {
  account = await createAccount(request)
  gear = await createGear(request, account, await createType(request, account))
  await signIn(page, account)
})

test('discarded gear is repaired and keeps its history', async ({ page, request }) => {
  await page.goto(gearPage(account, gear))
  await page.getByRole('button', { name: 'Prüfung erfassen' }).first().click()
  await page.getByRole('radio', { name: 'Ausgesondert' }).click()
  await page.getByLabel('Grund (optional)').fill('Nocke verschlissen')
  await page.getByRole('button', { name: 'Ausgesondert speichern' }).click()
  await expect(page.getByText('ausgesondert und deaktiviert')).toBeVisible()

  await page.getByRole('button', { name: 'Instand gesetzt' }).click()
  const dialog = page.getByRole('dialog', { name: 'Instandsetzung erfassen' })
  const save = dialog.getByRole('button', { name: 'Instandsetzung speichern' })

  // Without a note nothing is recorded.
  await save.click()
  await expect(dialog.getByText('Kurz festhalten, was instand gesetzt wurde')).toBeVisible()

  await dialog.getByLabel('Was wurde gemacht?').fill('Nocke getauscht, Funktionsprüfung ok')
  await save.click()
  await expect(page.getByText('Instandsetzung gespeichert')).toBeVisible()

  const history = page.getByRole('list', { name: 'Prüfungen, neueste zuerst' })
  await expect(history.getByRole('listitem')).toHaveCount(3)
  await expect(history.getByRole('listitem').nth(0)).toContainText('Instand gesetzt')
  await expect(history.getByRole('listitem').nth(0)).toContainText('Nocke getauscht, Funktionsprüfung ok')
  await expect(history.getByRole('listitem').nth(1)).toContainText('Ausgesondert')
  await expect(history.getByRole('listitem').nth(1)).toContainText('Nocke verschlissen')
  await expect(page.getByRole('button', { name: 'Prüfung erfassen' }).first()).toBeVisible()

  // The status card names the repair.
  await expect(page.locator('.gear-status')).toContainText('Instand gesetzt')

  // The Auswertung lists the repair with its note.
  await page.goto(`/#/o/${account.organization}/auswertung`)
  const row = page.getByRole('list', { name: 'Prüfungen, neueste zuerst' }).getByRole('listitem').first()
  await expect(row).toContainText('Instand gesetzt')
  await expect(row).toContainText('Nocke getauscht, Funktionsprüfung ok')

  const stored = await getGear(request, account, gear.id)
  expect(stored.active).toBe(true)
  expect(stored.checks.map((c) => [c.result, Boolean(c.repair), c.note ?? ''])).toEqual([
    ['Passed', true, 'Nocke getauscht, Funktionsprüfung ok'],
    ['Discarded', false, 'Nocke verschlissen'],
    ['Passed', false, ''],
  ])
})

test('a repair during an inspection is recorded without a connection', async ({ page, context, request }) => {
  await page.goto(gearPage(account, gear))
  await waitUntilReadyForOffline(page, account, 1)
  await goOffline(context, page)

  await page.getByRole('button', { name: 'Prüfung erfassen' }).first().click()
  await page.getByRole('radio', { name: 'Instand gesetzt' }).click()
  await page.getByLabel('Was wurde gemacht?').fill('Schraube ersetzt')
  await page.getByRole('button', { name: 'Instandsetzung speichern' }).click()

  const first = page.getByRole('list', { name: 'Prüfungen, neueste zuerst' }).getByRole('listitem').first()
  await expect(first).toContainText('Instand gesetzt')
  await expect(first).toContainText('Schraube ersetzt')
  await expect(first).toContainText('Noch nicht übertragen')

  await context.setOffline(false)
  await expect(syncBar(page)).toHaveCount(0, { timeout: 45_000 })
  await expect
    .poll(async () => (await getGear(request, account, gear.id)).checks.length, { timeout: 45_000 })
    .toBe(2)
  const [latest] = (await getGear(request, account, gear.id)).checks
  expect([latest.result, latest.repair, latest.note]).toEqual(['Passed', true, 'Schraube ersetzt'])

  // A plain inspection still works as before.
  await recordCheck(page, 'Bestanden')
  await expect.poll(async () => (await getGear(request, account, gear.id)).checks.length).toBe(3)
})
