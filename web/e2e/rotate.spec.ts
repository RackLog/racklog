// Turning the phone swaps the navigation bar for the rail. What is open at
// that moment stays open: a running scan, and a dialog with what was typed.

import { expect, test } from '@playwright/test'
import { createAccount, createGear, createType, gearList, gearPage, signIn, type Account, type Gear } from './helpers'

const landscape = { width: 915, height: 412 }

let account: Account
let gear: Gear

test.beforeEach(async ({ page, request }) => {
  account = await createAccount(request)
  gear = await createGear(request, account, await createType(request, account))
  await signIn(page, account)
})

test('a scan stays open when the phone is turned', async ({ page }) => {
  await page.goto(gearList(account))
  await page.getByRole('button', { name: 'Scannen', exact: true }).click()
  const scan = page.getByRole('dialog', { name: 'Code scannen' })
  await expect(scan).toBeVisible()

  await page.setViewportSize(landscape)
  await expect(page.getByRole('navigation', { name: 'Bereiche' })).toBeVisible()
  await expect(scan).toBeVisible()
})

test('a dialog keeps what was typed when the phone is turned', async ({ page }) => {
  await page.goto(gearPage(account, gear))
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click()
  await page.getByRole('menuitem', { name: 'Tag wechseln' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tag wechseln' })
  await dialog.getByLabel('Neuer Tag').fill('HALB-GETIPPT')

  await page.setViewportSize(landscape)
  await expect(dialog.getByLabel('Neuer Tag')).toHaveValue('HALB-GETIPPT')
})
