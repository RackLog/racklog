// The spare parts of a material type are kept in the type form: added one
// line at a time, renamed, moved and removed, and saved with the type.

import { expect, test, type APIRequestContext } from '@playwright/test'
import { createAccount, signIn, unique, type Account } from './helpers'

interface StoredType {
  name: string
  parts?: { id: number; name: string }[]
}

async function storedType(request: APIRequestContext, account: Account, name: string): Promise<StoredType> {
  const response = await request.get('/api/material-types', {
    headers: { Authorization: `Bearer ${account.token}`, 'X-Organization-ID': String(account.organization) },
  })
  expect(response.ok()).toBe(true)
  const types = (await response.json()) as StoredType[]
  const type = types.find((t) => t.name === name)
  expect(type).toBeDefined()
  return type as StoredType
}

test('a type keeps a list of spare parts', async ({ page, request }) => {
  const account = await createAccount(request)
  const name = unique('Sicherungsgerät')
  await signIn(page, account)
  await page.goto(`/#/o/${account.organization}/typen`)

  // A new type with three parts; Enter in a part goes on to the next one.
  await page.getByRole('button', { name: 'Eigener Typ' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Name', { exact: true }).fill(name)
  await form.locator('summary', { hasText: 'Ersatzteile' }).click()
  await form.getByRole('button', { name: 'Ersatzteil hinzufügen' }).click()
  await expect(form.getByLabel('Ersatzteil 1', { exact: true })).toBeFocused()
  await page.keyboard.type('Bremsgriff')
  await page.keyboard.press('Enter')
  await expect(form.getByLabel('Ersatzteil 2', { exact: true })).toBeFocused()
  await page.keyboard.type('Karabiner')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Seilklemme')

  // The same name twice is stopped before it is sent.
  await page.keyboard.press('Enter')
  await page.keyboard.type('karabiner ')
  await form.getByRole('button', { name: 'Anlegen' }).click()
  await expect(form.getByText('„karabiner“ steht schon in der Liste.')).toBeVisible()
  await form.getByRole('button', { name: 'karabiner entfernen', exact: true }).click()

  await form.getByRole('button', { name: 'Anlegen' }).click()
  await expect(page.getByText(`„${name}“ angelegt.`)).toBeVisible()
  const created = await storedType(request, account, name)
  expect(created.parts?.map((p) => p.name)).toEqual(['Bremsgriff', 'Karabiner', 'Seilklemme'])
  await expect(page.getByText('3 Ersatzteile')).toBeVisible()

  // Opened again: rename one, remove one, move the last one up.
  await page.getByRole('button', { name: `${name} bearbeiten` }).click()
  await expect(form.getByLabel('Ersatzteil 1', { exact: true })).toHaveValue('Bremsgriff')
  await expect(form.getByLabel('Ersatzteil 2', { exact: true })).toHaveValue('Karabiner')
  await expect(form.getByLabel('Ersatzteil 3', { exact: true })).toHaveValue('Seilklemme')
  await form.getByLabel('Ersatzteil 2', { exact: true }).fill('Karabiner HMS')
  await form.getByRole('button', { name: 'Bremsgriff entfernen' }).click()
  await form.getByRole('button', { name: 'Seilklemme nach oben' }).click()
  await expect(form.getByLabel('Ersatzteil 1', { exact: true })).toHaveValue('Seilklemme')

  // A part that exists cannot be left without a name.
  await form.getByLabel('Ersatzteil 2', { exact: true }).fill('')
  await form.getByRole('button', { name: 'Speichern' }).click()
  await expect(form.getByText('Namen eingeben oder das Teil entfernen.')).toBeVisible()
  await form.getByLabel('Ersatzteil 2', { exact: true }).fill('Karabiner HMS')

  await form.getByRole('button', { name: 'Speichern' }).click()
  await expect(page.getByText(`„${name}“ gespeichert.`)).toBeVisible()

  const byName = new Map(created.parts?.map((p) => [p.name, p.id]))
  const edited = await storedType(request, account, name)
  expect(edited.parts).toEqual([
    { id: byName.get('Seilklemme'), name: 'Seilklemme' },
    { id: byName.get('Karabiner'), name: 'Karabiner HMS' },
  ])
})
