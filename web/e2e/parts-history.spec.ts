// Spare parts: repairs name the parts they replaced, and the gear's page
// sums up per part when it was last replaced and how often.

import { expect, test, type APIRequestContext } from '@playwright/test'
import { createAccount, createGear, gearPage, signIn, unique, type Account } from './helpers'

async function post<T>(request: APIRequestContext, account: Account, path: string, body: unknown): Promise<T> {
  const response = await request.fetch(`/api${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${account.token}`,
      'X-Organization-ID': String(account.organization),
    },
    data: body,
  })
  const text = await response.text()
  if (!response.ok()) throw new Error(`POST ${path}: ${response.status()} ${text}`)
  return JSON.parse(text) as T
}

test('repairs name their parts and the page counts them', async ({ page, request }) => {
  const account = await createAccount(request)
  const type = await post<{ id: number; parts: { id: number; name: string }[] }>(request, account, '/material-types', {
    name: unique('Sicherungsgerät'),
    check_interval_days: 365,
    parts: [{ name: 'Seil' }, { name: 'Bremsnocke' }, { name: 'Karabiner' }],
  })
  const id = (name: string) => {
    const part = type.parts.find((p) => p.name === name)
    if (!part) throw new Error(`no part ${name}`)
    return part.id
  }
  const gear = await createGear(request, account, type.id)
  await post(request, account, `/materials/${gear.id}/checks`, {
    result: 'Passed',
    repair: true,
    parts: [id('Seil')],
    note: 'Seil verschlissen',
  })
  await post(request, account, `/materials/${gear.id}/checks`, {
    result: 'Passed',
    repair: true,
    parts: [id('Seil'), id('Bremsnocke')],
  })

  await signIn(page, account)
  await page.goto(gearPage(account, gear))

  const history = page.getByRole('list', { name: 'Prüfungen, neueste zuerst' })
  await expect(history.getByRole('listitem')).toHaveCount(3)
  await expect(history.getByRole('listitem').nth(0)).toContainText('Getauscht: Seil, Bremsnocke')
  await expect(history.getByRole('listitem').nth(1)).toContainText('Getauscht: Seil')
  await expect(history.getByRole('listitem').nth(1)).toContainText('Seil verschlissen')
  await expect(history.getByRole('listitem').nth(2)).not.toContainText('Getauscht')

  const section = page.getByRole('region', { name: /Ersatzteile/ })
  await expect(section.getByRole('heading')).toContainText('2 Instandsetzungen')
  const parts = section.getByRole('list', { name: 'Ersatzteile' }).getByRole('listitem')
  await expect(parts).toHaveCount(3)
  await expect(parts.nth(0)).toContainText('Seil')
  await expect(parts.nth(0)).toContainText('zuletzt getauscht am')
  await expect(parts.nth(0)).toContainText('2-mal')
  await expect(parts.nth(1)).toContainText('Bremsnocke')
  await expect(parts.nth(1)).toContainText('1-mal')
  await expect(parts.nth(2)).toContainText('Karabiner')
  await expect(parts.nth(2)).toContainText('noch nie getauscht')
})

test('gear of a type without parts shows no spare parts', async ({ page, request }) => {
  const account = await createAccount(request)
  const type = await post<{ id: number }>(request, account, '/material-types', {
    name: unique('Typ'),
    check_interval_days: 365,
  })
  const gear = await createGear(request, account, type.id)
  await signIn(page, account)
  await page.goto(gearPage(account, gear))
  await expect(page.getByRole('heading', { name: /Prüfhistorie/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: /Ersatzteile/ })).toHaveCount(0)
})
