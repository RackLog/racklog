// An existing material type gets a product from the public catalog: the
// product data comes from the catalog, name and interval stay the
// organization's own.

import { expect, test } from '@playwright/test'
import { createAccount, signIn, type Account } from './helpers'

let account: Account

async function types(request: import('@playwright/test').APIRequestContext) {
  const response = await request.get('/api/material-types', {
    headers: { Authorization: `Bearer ${account.token}`, 'X-Organization-ID': String(account.organization) },
  })
  return (await response.json()) as Record<string, unknown>[]
}

test('a catalog product is put behind an existing type', async ({ page, request }) => {
  account = await createAccount(request)
  const created = await request.post('/api/material-types', {
    headers: { Authorization: `Bearer ${account.token}`, 'X-Organization-ID': String(account.organization) },
    data: { name: 'Ascension', check_interval_days: 180 },
  })
  expect(created.ok()).toBe(true)

  await signIn(page, account)
  await page.goto(`/#/o/${account.organization}/typen`)
  await page.getByRole('button', { name: 'Ascension bearbeiten' }).click()
  await expect(page.getByText('Kein Katalogprodukt zugeordnet')).toBeVisible()

  // The catalog opens with the type's name as the search.
  await page.getByRole('button', { name: 'Zuordnen' }).click()
  await expect(page.getByLabel('Katalog durchsuchen')).toHaveValue('Ascension')
  await page.locator('.catalog-entry', { hasText: 'ASCENSION' }).first().click()

  await expect(page.getByText('Katalogprodukt: Petzl ASCENSION')).toBeVisible()
  await expect(page.getByLabel('Name')).toHaveValue('Ascension')
  await expect(page.getByLabel('Intervall (Tage)')).toHaveValue('180')
  await expect(page.getByLabel('Hersteller')).toHaveValue('Petzl')
  await page.getByRole('button', { name: 'Speichern' }).click()
  await expect(page.getByText('„Ascension“ gespeichert.')).toBeVisible()

  const [stored] = await types(request)
  expect(stored).toMatchObject({
    name: 'Ascension',
    check_interval_days: 180,
    manufacturer: 'Petzl',
    model: 'ASCENSION',
    part_number: 'B17A',
    catalog_key: 'petzl-ascension-b17a',
  })

  // The link can be taken off again; the product data stays.
  await page.getByRole('button', { name: 'Ascension bearbeiten' }).click()
  await page.getByRole('button', { name: 'Lösen' }).click()
  await page.getByRole('button', { name: 'Speichern' }).click()
  // The message of the first save may still be shown, so wait for the server.
  await expect.poll(async () => (await types(request))[0]).toMatchObject({ manufacturer: 'Petzl', catalog_key: '' })
})
