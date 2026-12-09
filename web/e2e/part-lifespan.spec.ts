// Lifespans of spare parts and lifespans counted from the first use: a
// repair records the production month of each new part, the gear's page
// warns when a part or the gear runs out, and the forms set it all up.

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
} from './helpers'

interface ReplacedPart {
  part_id?: number
  name: string
  production_date?: string
}

interface TypeWithParts {
  id: number
  name: string
  parts: { id: number; name: string; lifespan_years?: number }[]
}

async function api<T>(request: APIRequestContext, account: Account, method: string, path: string, body?: unknown) {
  const response = await request.fetch(`/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${account.token}`, 'X-Organization-ID': String(account.organization) },
    data: body,
  })
  const text = await response.text()
  if (!response.ok()) throw new Error(`${method} ${path}: ${response.status()} ${text}`)
  return (text ? JSON.parse(text) : undefined) as T
}

const partId = (type: TypeWithParts, name: string): number => {
  const part = type.parts.find((p) => p.name === name)
  if (!part) throw new Error(`no part ${name}`)
  return part.id
}

/** The month `months` from now, "YYYY-MM". */
function monthFromNow(months: number): string {
  const date = new Date()
  date.setDate(1)
  date.setMonth(date.getMonth() + months)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

/** "März 2030" for a month "YYYY-MM". */
const monthName = (month: string): string =>
  new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1).toLocaleDateString('de-DE', {
    month: 'long',
    year: 'numeric',
  })

const latestReplaced = async (request: APIRequestContext, account: Account, gear: Gear): Promise<ReplacedPart[]> =>
  ((await getGear(request, account, gear.id)).checks[0] as { replaced_parts?: ReplacedPart[] }).replaced_parts ?? []

test('a repair records the production month of the new parts, also offline', async ({ page, context, request }) => {
  const account = await createAccount(request)
  const type = await api<TypeWithParts>(request, account, 'POST', '/material-types', {
    name: unique('Sicherungsgerät'),
    check_interval_days: 365,
    parts: [{ name: 'Seil' }, { name: 'Bremsnocke' }, { name: 'Karabiner' }],
  })
  const gear = await createGear(request, account, type.id)
  await signIn(page, account)
  await page.goto(gearPage(account, gear))

  await page.getByRole('button', { name: 'Prüfung erfassen' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Prüfung erfassen' })
  await dialog.getByRole('radio', { name: 'Instand gesetzt' }).click()
  const months = dialog.getByRole('group', { name: 'Herstellung der neuen Teile (optional)' })
  await expect(months).toHaveCount(0)
  const parts = dialog.getByRole('group', { name: 'Was wurde getauscht?' })
  await parts.getByRole('button', { name: 'Seil' }).click()
  await parts.getByRole('button', { name: 'Bremsnocke' }).click()
  await expect(months.getByLabel('Seil')).toHaveValue('')
  await months.getByLabel('Seil').fill('2025-03')
  await dialog.getByRole('button', { name: 'Instandsetzung speichern' }).click()
  await expect(page.getByText('Instandsetzung gespeichert')).toBeVisible()

  expect(await latestReplaced(request, account, gear)).toEqual([
    { part_id: partId(type, 'Seil'), name: 'Seil', production_date: '2025-03' },
    { part_id: partId(type, 'Bremsnocke'), name: 'Bremsnocke' },
  ])
  const history = page.getByRole('list', { name: 'Prüfungen, neueste zuerst' })
  await expect(history.getByRole('listitem').first()).toContainText('Getauscht: Seil (Herst. 03/2025), Bremsnocke')

  // Without a connection the month waits on the device with the repair.
  await waitUntilReadyForOffline(page, account, 1)
  await goOffline(context, page)
  await page.getByRole('button', { name: 'Prüfung erfassen' }).first().click()
  await page.getByRole('radio', { name: 'Instand gesetzt' }).click()
  await page.getByRole('group', { name: 'Was wurde getauscht?' }).getByRole('button', { name: 'Karabiner' }).click()
  await page.getByLabel('Karabiner').fill('2024-11')
  await page.getByRole('button', { name: 'Instandsetzung speichern' }).click()
  await expect(history.getByRole('listitem').first()).toContainText('Getauscht: Karabiner (Herst. 11/2024)')
  await expect(history.getByRole('listitem').first()).toContainText('Noch nicht übertragen')

  await context.setOffline(false)
  await expect(syncBar(page)).toHaveCount(0, { timeout: 45_000 })
  await expect
    .poll(async () => (await getGear(request, account, gear.id)).checks.length, { timeout: 45_000 })
    .toBe(3)
  expect(await latestReplaced(request, account, gear)).toEqual([
    { part_id: partId(type, 'Karabiner'), name: 'Karabiner', production_date: '2024-11' },
  ])
})

test('the gear page warns when a part runs out, and keeps a renamed part', async ({ page, request }) => {
  const account = await createAccount(request)
  const type = await api<TypeWithParts>(request, account, 'POST', '/material-types', {
    name: unique('Sicherungsgerät'),
    check_interval_days: 365,
    lifespan_years: 10,
    parts: [
      { name: 'Seil', lifespan_years: 5 },
      { name: 'Bremsnocke', lifespan_years: 3 },
      { name: 'Karabiner', lifespan_years: 4 },
      { name: 'Feder' },
    ],
  })
  // Made 30 months ago: the original cam (3 years) runs out in 6 months.
  const produced = monthFromNow(-30)
  const gear = await createGear(request, account, type.id)
  await api(request, account, 'PUT', `/materials/${gear.id}`, { material_type_id: type.id, production_date: produced })
  // The rope was replaced by one made 6 years ago, so it ran out a year ago;
  // the carabiner by one of unknown age.
  const ropeMade = monthFromNow(-72)
  await api(request, account, 'POST', `/materials/${gear.id}/checks`, {
    result: 'Passed',
    repair: true,
    parts: [partId(type, 'Seil'), partId(type, 'Karabiner')],
    part_production_dates: [ropeMade, ''],
  })

  await signIn(page, account)
  await page.goto(gearPage(account, gear))
  const warnings = page.locator('.gear-status-warning')
  const ropeEnd = monthName(monthFromNow(-12))
  const camEnd = monthName(monthFromNow(6))
  await expect(warnings).toHaveText([
    `Seil: Lebensdauer seit ${ropeEnd} abgelaufen`,
    `Bremsnocke (Originalteil): Lebensdauer endet ${camEnd}`,
  ])

  const parts = page.getByRole('list', { name: 'Ersatzteile' }).getByRole('listitem')
  await expect(parts).toHaveCount(4)
  await expect(parts.nth(0)).toContainText(`Teil von ${monthName(ropeMade)}, Lebensdauer seit ${ropeEnd} abgelaufen`)
  await expect(parts.nth(1)).toContainText(`noch nie getauscht`)
  await expect(parts.nth(1)).toContainText(`Originalteil, Lebensdauer bis ${camEnd}`)
  await expect(parts.nth(2)).toContainText('4 J. Lebensdauer, Herstellung des neuen Teils nicht erfasst')
  await expect(parts.nth(3)).not.toContainText('Lebensdauer')

  // An older app renames the rope without knowing lifespans: it keeps its
  // lifespan and its history.
  await api(request, account, 'PUT', `/material-types/${type.id}`, {
    name: type.name,
    check_interval_days: 365,
    lifespan_years: 10,
    parts: type.parts.map(({ id, name }) => ({ id, name: name === 'Seil' ? 'Hauptseil' : name })),
  })
  await page.reload()
  await expect(parts.nth(0)).toContainText('Hauptseil')
  await expect(parts.nth(0)).toContainText('1-mal')
  await expect(parts.nth(0)).toContainText(`Teil von ${monthName(ropeMade)}`)
  await expect(warnings.first()).toHaveText(`Hauptseil: Lebensdauer seit ${ropeEnd} abgelaufen`)
})

test('a type counts its lifespan from the first use, and gear records it', async ({ page, request }) => {
  const account = await createAccount(request)
  const name = unique('Seil')
  await signIn(page, account)
  await page.goto(`/#/o/${account.organization}/typen`)

  await page.getByRole('button', { name: 'Eigener Typ' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Name', { exact: true }).fill(name)
  await expect(form.getByLabel('Lebensdauer ab')).toHaveCount(0)
  await form.getByLabel('Lebensdauer (J.)').fill('3')
  await form.getByLabel('Lebensdauer ab').selectOption({ label: 'Erstbenutzung' })
  await form.locator('summary', { hasText: 'Ersatzteile' }).click()
  await form.getByRole('button', { name: 'Ersatzteil hinzufügen' }).click()
  await page.keyboard.type('Mantel')
  await form.getByRole('button', { name: 'Lebensdauer einzelner Teile' }).click()
  await form.getByLabel('Lebensdauer Mantel in Jahren').fill('2')
  await form.getByRole('button', { name: 'Anlegen' }).click()
  await expect(page.getByText(`„${name}“ angelegt.`)).toBeVisible()

  const types = await api<(TypeWithParts & { lifespan_from: string; lifespan_years: number })[]>(
    request,
    account,
    'GET',
    '/material-types',
  )
  const type = types.find((t) => t.name === name)
  expect(type?.lifespan_from).toBe('first_use')
  expect(type?.parts.map((p) => [p.name, p.lifespan_years])).toEqual([['Mantel', 2]])

  // Without a first use the lifespan counts from production, and says so.
  const gear = await createGear(request, account, type?.id ?? 0)
  const produced = monthFromNow(-30)
  await api(request, account, 'PUT', `/materials/${gear.id}`, { material_type_id: type?.id, production_date: produced })
  await page.goto(gearPage(account, gear))
  const warnings = page.locator('.gear-status-warning')
  await expect(warnings.first()).toHaveText(
    `Lebensdauer endet ${monthName(monthFromNow(6))} (ab Herstellung, Erstbenutzung fehlt)`,
  )
  await expect(page.getByText('3 Jahre ab Erstbenutzung')).toBeVisible()

  // With a first use from the form it counts from there.
  const firstUse = new Date()
  firstUse.setDate(1)
  firstUse.setMonth(firstUse.getMonth() - 26)
  const day = `${firstUse.getFullYear()}-${String(firstUse.getMonth() + 1).padStart(2, '0')}-15`
  await page.getByRole('button', { name: 'Bearbeiten' }).first().click()
  const edit = page.getByRole('dialog')
  await edit.getByLabel('Erstbenutzung').fill(day)
  await edit.getByRole('button', { name: 'Speichern' }).click()
  await expect(edit).toHaveCount(0)
  expect((await getGear(request, account, gear.id)) as unknown as { first_use_date: string }).toMatchObject({
    first_use_date: day,
  })
  const end = new Date(firstUse.getFullYear() + 3, firstUse.getMonth(), 15)
  await expect(warnings.first()).toHaveText(
    `Lebensdauer endet ${end.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })}`,
  )
  const shown = new Date(firstUse.getFullYear(), firstUse.getMonth(), 15).toLocaleDateString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
  await expect(page.locator('.gear-fact').filter({ has: page.getByText('Erstbenutzung', { exact: true }) })).toHaveText(
    `Erstbenutzung${shown}`,
  )
})

test('a month typed as text must be a month before the repair is saved', async ({ page, request }) => {
  const account = await createAccount(request)
  const type = await api<TypeWithParts>(request, account, 'POST', '/material-types', {
    name: unique('Sicherungsgerät'),
    check_interval_days: 365,
    parts: [{ name: 'Seil' }],
  })
  const gear = await createGear(request, account, type.id)
  await signIn(page, account)
  await page.goto(gearPage(account, gear))
  await page.getByRole('button', { name: 'Prüfung erfassen' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Prüfung erfassen' })
  await dialog.getByRole('radio', { name: 'Instand gesetzt' }).click()
  await dialog.getByRole('group', { name: 'Was wurde getauscht?' }).getByRole('button', { name: 'Seil' }).click()

  // As in browsers without a month picker, which show a plain text field.
  await dialog.getByLabel('Seil').evaluate((input: HTMLInputElement) => {
    input.type = 'text'
  })
  await dialog.getByLabel('Seil').fill('03/2025')
  await dialog.getByRole('button', { name: 'Instandsetzung speichern' }).click()
  await expect(dialog.getByText('Monat als JJJJ-MM, z. B. 2025-03')).toBeVisible()
  await expect(dialog.getByLabel('Seil')).toBeFocused()
  expect((await getGear(request, account, gear.id)).checks).toHaveLength(1)

  await dialog.getByLabel('Seil').fill('2025-03')
  await expect(dialog.getByText('Monat als JJJJ-MM, z. B. 2025-03')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Instandsetzung speichern' }).click()
  await expect(page.getByText('Instandsetzung gespeichert')).toBeVisible()
  expect(await latestReplaced(request, account, gear)).toEqual([
    { part_id: partId(type, 'Seil'), name: 'Seil', production_date: '2025-03' },
  ])
})

test('without its history offline, the gear page claims nothing about its parts', async ({ page, context, request }) => {
  const account = await createAccount(request)
  const type = await api<TypeWithParts>(request, account, 'POST', '/material-types', {
    name: unique('Sicherungsgerät'),
    check_interval_days: 365,
    parts: [{ name: 'Seil', lifespan_years: 3 }],
  })
  // The original rope ran out long ago, but it was replaced last month.
  const gear = await createGear(request, account, type.id)
  await api(request, account, 'PUT', `/materials/${gear.id}`, { material_type_id: type.id, production_date: monthFromNow(-48) })
  await api(request, account, 'POST', `/materials/${gear.id}/checks`, {
    result: 'Passed',
    repair: true,
    parts: [partId(type, 'Seil')],
    part_production_dates: [monthFromNow(-1)],
  })

  await signIn(page, account)
  await page.goto(`/#/o/${account.organization}/material`)
  await waitUntilReadyForOffline(page, account, 1)
  await goOffline(context, page)
  // Never opened with a connection: only the list row is on the device.
  await page.goto(gearPage(account, gear))
  await expect(page.getByText('Ohne Verbindung ist von diesem Material nur der Listeneintrag')).toBeVisible()
  await expect(page.locator('.gear-status-warning')).toHaveCount(0)
})
