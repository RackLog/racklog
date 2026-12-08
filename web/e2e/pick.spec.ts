// Gear can be picked in the list: tick pieces across searches, then put them
// into a collection or hand them to the page that changes several at once.
// While picking, a scan ticks a piece instead of opening it.

import { expect, test, type Page } from '@playwright/test'
import {
  createAccount,
  createCollection,
  createGear,
  createType,
  gearList,
  signIn,
  unique,
  type Account,
  type Gear,
} from './helpers'

let account: Account
let first: Gear
let second: Gear
let third: Gear

test.beforeEach(async ({ page, request }) => {
  account = await createAccount(request)
  const type = await createType(request, account)
  first = await createGear(request, account, type)
  second = await createGear(request, account, type)
  third = await createGear(request, account, type)
  await signIn(page, account)
})

async function startPicking(page: Page) {
  await page.goto(gearList(account))
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click()
  await page.getByRole('menuitem', { name: /Auswählen/ }).click()
  await expect(page.getByRole('toolbar', { name: 'Auswahl' })).toBeVisible()
}

const search = (page: Page, text: string) => page.getByLabel('Material suchen').fill(text)
const row = (page: Page, gear: Gear) => page.getByRole('checkbox', { name: new RegExp(gear.tag) })

test('picked gear from two searches goes into a collection', async ({ page, request }) => {
  const name = unique('Baumpflege')
  await createCollection(request, account, name)
  await startPicking(page)

  // A tap ticks instead of opening; the ticks stay when the search changes.
  // (A whole tag would tick on its own, so the searches leave a bit out.)
  await search(page, first.tag.slice(0, -1))
  await row(page, first).click()
  await expect(row(page, first)).toHaveAttribute('aria-checked', 'true')
  await expect(page).toHaveURL(/\/material$/)
  await search(page, second.tag.slice(0, -1))
  await row(page, second).click()
  await expect(page.getByRole('heading', { name: '2 ausgewählt' })).toBeVisible()

  await page.getByRole('toolbar', { name: 'Auswahl' }).getByRole('button', { name: 'Sammlung' }).click()
  await page.getByRole('menuitem', { name }).click()
  const dialog = page.getByRole('dialog', { name: `2 Teile in „${name}“?` })
  await dialog.getByRole('button', { name: 'Zuordnen' }).click()
  await expect(page.getByText(`2 Teile in „${name}“.`)).toBeVisible()
  await expect(page.getByRole('toolbar', { name: 'Auswahl' })).toHaveCount(0)

  // The list shows the collection on both, and not on the third.
  await search(page, '')
  const list = page.getByRole('list', { name: 'Material' })
  await expect(list.getByRole('listitem').filter({ hasText: first.tag })).toContainText(name)
  await expect(list.getByRole('listitem').filter({ hasText: second.tag })).toContainText(name)
  await expect(list.getByRole('listitem').filter({ hasText: third.tag })).not.toContainText(name)
})

test('picked gear goes to the bulk edit, and a scan ticks instead of opening', async ({ page }) => {
  await startPicking(page)

  // A search for exactly one tag, as a scan sends it, ticks that piece.
  const input = page.getByLabel('Material suchen')
  await input.fill(third.tag)
  await input.press('Enter')
  await expect(page.getByText(`„${third.tag}“ ausgewählt.`)).toBeVisible()
  await expect(page).toHaveURL(/\/material$/)
  await expect(input).toHaveValue('')

  await row(page, first).click()
  await expect(page.getByRole('heading', { name: '2 ausgewählt' })).toBeVisible()
  await page.getByRole('toolbar', { name: 'Auswahl' }).getByRole('button', { name: 'Ändern' }).click()

  await expect(page.getByRole('heading', { name: 'Mehrere Teile ändern' })).toBeVisible()
  const collected = page.getByRole('list', { name: 'Gesammelte Teile' })
  await expect(collected.getByRole('listitem')).toHaveCount(2)
  await expect(collected).toContainText(first.tag)
  await expect(collected).toContainText(third.tag)
})

test('all found gear is ticked at once, and Escape ends picking', async ({ page }) => {
  await startPicking(page)
  await page.getByRole('button', { name: 'Alle auswählen' }).click()
  await expect(page.getByRole('heading', { name: '3 ausgewählt' })).toBeVisible()
  for (const gear of [first, second, third]) await expect(row(page, gear)).toHaveAttribute('aria-checked', 'true')

  await page.getByRole('button', { name: 'Alle abwählen' }).click()
  await expect(page.getByRole('heading', { name: 'Auswählen' })).toBeVisible()

  // In the search, Escape only empties the search.
  const input = page.getByLabel('Material suchen')
  await input.fill('xyz')
  await input.press('Escape')
  await expect(page.getByRole('toolbar', { name: 'Auswahl' })).toBeVisible()
  await input.blur()

  await page.keyboard.press('Escape')
  await expect(page.getByRole('toolbar', { name: 'Auswahl' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: new RegExp(first.tag) })).toBeVisible()
})
