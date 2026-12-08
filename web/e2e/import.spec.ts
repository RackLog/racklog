// The import page asks for the file first. Type, day of recording and
// collection only matter for an own list and only show for one; a file that
// is neither an own list nor a Scannable export only gets a note.

import { expect, test, type Page } from '@playwright/test'
import { createAccount, createType, gearList, signIn, unique, type Account } from './helpers'

let account: Account

test.beforeEach(async ({ page, request }) => {
  account = await createAccount(request)
  await signIn(page, account)
})

const choose = (page: Page, name: string, text: string) =>
  page.getByLabel('CSV-Datei').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) })

test('the three-dot menu leads to the import, which asks for the file first', async ({ page }) => {
  await page.goto(gearList(account))
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click()
  const item = page.getByRole('menuitem', { name: /Importieren/ })
  await expect(item).toContainText('Scannable-Export oder eigene Liste')
  await item.click()

  await expect(page.getByRole('heading', { name: 'Importieren' })).toBeVisible()
  await expect(page.getByText('Inventar-Export aus Scannable oder eigene Liste')).toBeVisible()
  await expect(page.getByLabel('Materialtyp')).toHaveCount(0)
  await expect(page.getByLabel('Erfassungsdatum')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /importieren/ })).toHaveCount(0)
})

test('without types the first steps offer the Scannable import', async ({ page }) => {
  // A new organization has no types; a Scannable export brings its own.
  await page.goto(`/#/o/${account.organization}/uebersicht`)
  const card = page.locator('.card', { hasText: 'Erste Schritte' })
  await card.getByRole('link', { name: 'Aus Scannable importieren' }).click()
  await expect(page.getByRole('heading', { name: 'Importieren' })).toBeVisible()
})

test('an own list asks for the type and imports every row', async ({ page, request }) => {
  const typeName = unique('Listentyp')
  await createType(request, account, typeName)
  const first = unique('LIST').toUpperCase()
  const second = unique('LIST').toUpperCase()

  await page.goto(`/#/o/${account.organization}/import`)
  await choose(page, 'liste.csv', `tag_id;alt_name;date\n${first};Seil 1;17.03.2025\n${second};Seil 2;17.03.2025\n`)

  await expect(page.getByText(/Eigene Liste · 2 Zeilen/)).toBeVisible()
  await expect(page.getByLabel('Erfassungsdatum')).toBeVisible()
  await page.getByLabel('Materialtyp').selectOption({ label: typeName })
  await page.getByRole('button', { name: '2 Zeilen importieren' }).click()

  await expect(page.getByRole('heading', { name: 'Ergebnis' })).toBeVisible()
  await expect(page.getByText('2', { exact: true }).first()).toBeVisible()
  await page.goto(gearList(account))
  await expect(page.getByText(first).first()).toBeVisible()
  await expect(page.getByText(second).first()).toBeVisible()
})

test('another file gets a note and no fields', async ({ page }) => {
  await page.goto(`/#/o/${account.organization}/import`)
  await choose(page, 'adressen.csv', 'name;ort\nErika;Köln\n')

  await expect(page.getByText(/Kein Scannable-Export und keine eigene Liste/)).toBeVisible()
  await expect(page.getByLabel('Materialtyp')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /importieren/ })).toHaveCount(0)
})
