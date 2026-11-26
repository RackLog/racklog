// Collections split the gear of an organization: an admin creates one on its
// page, puts gear into it, and the gear list filters by it.

import { expect, test } from '@playwright/test'
import { createAccount, createGear, createType, gearList, gearPage, signIn, unique, type Account, type Gear } from './helpers'

let account: Account
let inside: Gear
let outside: Gear

test.beforeEach(async ({ page, request }) => {
  account = await createAccount(request)
  const type = await createType(request, account)
  inside = await createGear(request, account, type)
  outside = await createGear(request, account, type)
  await signIn(page, account)
})

test('a new collection holds gear and filters the list', async ({ page }) => {
  const name = unique('Kletterwald')

  await page.goto(`/#/o/${account.organization}/sammlungen`)
  await page.getByRole('button', { name: 'Neue Sammlung' }).click()
  await page.getByLabel('Name').fill(name)
  await page.getByRole('button', { name: 'Anlegen' }).click()
  await expect(page.getByText(`„${name}“ angelegt.`)).toBeVisible()
  await expect(page.getByRole('link', { name })).toBeVisible()

  // Put one piece into it from its edit form.
  await page.goto(gearPage(account, inside))
  await page.getByRole('button', { name: 'Bearbeiten' }).first().click()
  await page.getByLabel('Sammlung').selectOption({ label: name })
  await page.getByRole('button', { name: 'Speichern' }).click()
  await expect(page.getByText(name).first()).toBeVisible()

  // The link on the collections page opens the filtered list.
  await page.goto(`/#/o/${account.organization}/sammlungen`)
  await page.getByRole('link', { name: new RegExp(name) }).click()
  await expect(page.getByText(inside.tag).first()).toBeVisible()
  await expect(page.getByText(outside.tag)).toHaveCount(0)

  // Deleting the collection keeps the gear, now without a collection.
  await page.goto(`/#/o/${account.organization}/sammlungen`)
  await page.getByRole('button', { name: `${name} bearbeiten` }).click()
  await page.getByRole('menuitem', { name: 'Löschen' }).click()
  await page.getByRole('button', { name: 'Löschen' }).click()
  await expect(page.getByText(`„${name}“ gelöscht.`)).toBeVisible()
  await page.goto(gearList(account))
  await expect(page.getByText(inside.tag).first()).toBeVisible()
})
