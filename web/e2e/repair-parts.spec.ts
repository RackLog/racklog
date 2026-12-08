// A repair that names the spare parts it replaced: picked in the inspection
// sheet, sent as part IDs, also through the offline queue, and enough
// without a note.

import { expect, test, type APIRequestContext } from '@playwright/test'
import {
  createAccount,
  createGear,
  gearPage,
  getGear,
  goOffline,
  signIn,
  syncBar,
  unique,
  waitUntilReadyForOffline,
  type Account,
  type Gear,
  type ServerCheck,
} from './helpers'

type CheckWithParts = ServerCheck & { parts?: string[] }

interface TypeWithParts {
  id: number
  name: string
  check_interval_days: number
  parts: { id: number; name: string }[]
}

async function typeRequest(request: APIRequestContext, account: Account, method: string, path: string, body: unknown) {
  const response = await request.fetch(`/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${account.token}`,
      'X-Organization-ID': String(account.organization),
    },
    data: body,
  })
  const text = await response.text()
  if (!response.ok()) throw new Error(`${method} ${path}: ${response.status()} ${text}`)
  return text
}

async function createTypeWithParts(request: APIRequestContext, account: Account, parts: string[]): Promise<TypeWithParts> {
  const text = await typeRequest(request, account, 'POST', '/material-types', {
    name: unique('Sicherungsgerät'),
    check_interval_days: 365,
    parts: parts.map((name) => ({ name })),
  })
  return JSON.parse(text) as TypeWithParts
}

const latestCheck = async (request: APIRequestContext, account: Account, gear: Gear): Promise<CheckWithParts> =>
  (await getGear(request, account, gear.id)).checks[0] as CheckWithParts

let account: Account
let type: TypeWithParts
let gear: Gear

test.beforeEach(async ({ page, request }) => {
  account = await createAccount(request)
  type = await createTypeWithParts(request, account, ['Seil', 'Bremsnocke', 'Karabiner'])
  gear = await createGear(request, account, type.id)
  await signIn(page, account)
})

test('a repair with replaced parts needs no note', async ({ page, request }) => {
  await page.goto(gearPage(account, gear))
  await page.getByRole('button', { name: 'Prüfung erfassen' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Prüfung erfassen' })

  // Passed and discarded inspections do not offer parts.
  await dialog.getByRole('radio', { name: 'Bestanden' }).click()
  await expect(dialog.getByRole('group', { name: 'Was wurde getauscht?' })).toHaveCount(0)

  await dialog.getByRole('radio', { name: 'Instand gesetzt' }).click()
  const parts = dialog.getByRole('group', { name: 'Was wurde getauscht?' })
  await expect(parts.getByRole('button')).toHaveText(['Seil', 'Bremsnocke', 'Karabiner'])

  // Neither a part nor a note: nothing is recorded.
  const save = dialog.getByRole('button', { name: 'Instandsetzung speichern' })
  await save.click()
  await expect(dialog.getByText('Getauschtes Teil wählen oder kurz festhalten')).toBeVisible()

  await parts.getByRole('button', { name: 'Seil' }).click()
  await parts.getByRole('button', { name: 'Bremsnocke' }).click()
  await expect(parts.getByRole('button', { name: 'Seil' })).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.getByLabel('Notiz (optional)')).toHaveValue('')
  await save.click()
  await expect(page.getByText('Instandsetzung gespeichert')).toBeVisible()

  const latest = await latestCheck(request, account, gear)
  expect(latest.repair).toBe(true)
  expect(latest.note ?? '').toBe('')
  expect([...(latest.parts ?? [])].sort()).toEqual(['Bremsnocke', 'Seil'])
})

test('parts picked for a repair are not sent with another result', async ({ page, request }) => {
  await page.goto(gearPage(account, gear))
  await page.getByRole('button', { name: 'Prüfung erfassen' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Prüfung erfassen' })
  await dialog.getByRole('radio', { name: 'Instand gesetzt' }).click()
  await dialog.getByRole('group', { name: 'Was wurde getauscht?' }).getByRole('button', { name: 'Seil' }).click()
  await dialog.getByRole('radio', { name: 'Bestanden' }).click()
  await dialog.getByRole('button', { name: 'Bestanden speichern' }).click()

  await expect.poll(async () => (await getGear(request, account, gear.id)).checks.length).toBe(2)
  const latest = await latestCheck(request, account, gear)
  expect(latest.repair ?? false).toBe(false)
  expect(latest.parts ?? []).toEqual([])
})

test('a repair with parts is recorded without a connection', async ({ page, context, request }) => {
  await page.goto(gearPage(account, gear))
  await waitUntilReadyForOffline(page, account, 1)
  await goOffline(context, page)

  await page.getByRole('button', { name: 'Prüfung erfassen' }).first().click()
  await page.getByRole('radio', { name: 'Instand gesetzt' }).click()
  const parts = page.getByRole('group', { name: 'Was wurde getauscht?' })
  await parts.getByRole('button', { name: 'Karabiner' }).click()
  await page.getByRole('button', { name: 'Instandsetzung speichern' }).click()

  const first = page.getByRole('list', { name: 'Prüfungen, neueste zuerst' }).getByRole('listitem').first()
  await expect(first).toContainText('Instand gesetzt')
  await expect(first).toContainText('Karabiner')
  await expect(first).toContainText('Noch nicht übertragen')

  await context.setOffline(false)
  await expect(syncBar(page)).toHaveCount(0, { timeout: 45_000 })
  await expect
    .poll(async () => (await getGear(request, account, gear.id)).checks.length, { timeout: 45_000 })
    .toBe(2)
  const latest = await latestCheck(request, account, gear)
  expect([latest.result, latest.repair, latest.parts]).toEqual(['Passed', true, ['Karabiner']])
})

test('a repair recorded offline arrives after its part was taken off the type', async ({ page, context, request }) => {
  await page.goto(gearPage(account, gear))
  await waitUntilReadyForOffline(page, account, 1)
  await goOffline(context, page)

  await page.getByRole('button', { name: 'Prüfung erfassen' }).first().click()
  await page.getByRole('radio', { name: 'Instand gesetzt' }).click()
  await page.getByRole('group', { name: 'Was wurde getauscht?' }).getByRole('button', { name: 'Karabiner' }).click()
  await page.getByRole('button', { name: 'Instandsetzung speichern' }).click()
  await expect(syncBar(page)).toContainText('1 Prüfung wartet')

  // Meanwhile someone else takes the part off the type.
  await typeRequest(request, account, 'PUT', `/material-types/${type.id}`, {
    name: type.name,
    check_interval_days: type.check_interval_days,
    parts: type.parts.filter((part) => part.name !== 'Karabiner'),
  })

  await context.setOffline(false)
  // A refused inspection would stay in the bar as not taken.
  await expect(syncBar(page)).toHaveCount(0, { timeout: 45_000 })
  await expect
    .poll(async () => (await getGear(request, account, gear.id)).checks.length, { timeout: 45_000 })
    .toBe(2)
  const latest = await latestCheck(request, account, gear)
  expect([latest.result, latest.repair, latest.parts]).toEqual(['Passed', true, ['Karabiner']])

  await page.reload()
  const first = page.getByRole('list', { name: 'Prüfungen, neueste zuerst' }).getByRole('listitem').first()
  await expect(first).toContainText('Getauscht: Karabiner')
  await expect(first).not.toContainText('Noch nicht übertragen')
})
