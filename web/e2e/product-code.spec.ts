// Manufacturer's codes: the web app reads them like the server
// (backend/productcode, same cases), a code typed or scanned into the search
// opens the piece with the serial number in it, also without a connection,
// and new gear scanned by such a code starts with its serial number.

import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { parseProductCode, type ProductCode } from '../src/scanner/productCode'
import {
  createAccount,
  createType,
  gearList,
  goOffline,
  signIn,
  waitUntilReadyForOffline,
  type Account,
} from './helpers'

const cases = JSON.parse(
  readFileSync(new URL('../../backend/productcode/testdata/codes.json', import.meta.url), 'utf8'),
) as { name: string; code: string; want: ProductCode | null }[]

test.describe('the rules of the server', () => {
  for (const { name, code, want } of cases) {
    test(name, () => {
      expect(parseProductCode(code)).toEqual(want)
    })
  }
})

test.describe('in the app', () => {
  let account: Account

  test.beforeEach(async ({ page, request }) => {
    account = await createAccount(request)
    await signIn(page, account)
  })

  test('a GS1 code in the search opens the piece with its serial number, online and offline', async ({
    page,
    context,
    request,
  }) => {
    const serial = `SN${Date.now().toString(36)}${process.pid.toString(36)}`.toUpperCase()
    const typeId = await createType(request, account)
    const response = await request.post('/api/materials', {
      headers: { Authorization: `Bearer ${account.token}`, 'X-Organization-ID': String(account.organization) },
      data: { tag_id: `TAG-${serial}`, serial_number: serial, material_type_id: typeId },
    })
    expect(response.ok()).toBe(true)
    const code = `(01)04012345678901(21)${serial}(11)240500`

    await page.goto(gearList(account))
    const search = page.getByLabel('Material suchen')
    await search.fill(code)
    await search.press('Enter')
    await expect(page).toHaveURL(/\/material\/\d+$/)
    await expect(page.getByText(serial, { exact: true })).toBeVisible()

    // The device stored the gear list at sign-in, before the piece existed.
    await page.goto(gearList(account))
    await page.reload()
    await waitUntilReadyForOffline(page, account, 1)
    await goOffline(context, page)
    await page.getByLabel('Material suchen').fill(code)
    await page.getByLabel('Material suchen').press('Enter')
    await expect(page).toHaveURL(/\/material\/\d+$/)
    await expect(page.getByText(serial, { exact: true })).toBeVisible()
    await context.setOffline(false)
  })

  test('the Multimodus finds gear by the serial number in a code without a connection', async ({
    page,
    context,
    request,
  }) => {
    const serial = `MM${Date.now().toString(36)}${process.pid.toString(36)}`.toUpperCase()
    const typeId = await createType(request, account)
    const response = await request.post('/api/materials', {
      headers: { Authorization: `Bearer ${account.token}`, 'X-Organization-ID': String(account.organization) },
      data: { tag_id: `TAG-${serial}`, serial_number: serial, material_type_id: typeId },
    })
    expect(response.ok()).toBe(true)

    await page.goto(gearList(account))
    await page.reload()
    await waitUntilReadyForOffline(page, account, 1)
    await goOffline(context, page)
    await page.goto(`/#/o/${account.organization}/multi`)
    const field = page.getByPlaceholder('Tag-ID scannen')
    await field.fill(`(01)04012345678901(21)${serial}`)
    await field.press('Enter')

    const entry = page.getByRole('list', { name: 'Scans, neueste zuerst' }).getByRole('listitem').first()
    await expect(entry).toContainText('nur auf diesem Gerät gespeichert')
    await expect(entry).toContainText(`TAG-${serial}`)
    await context.setOffline(false)
  })

  test('the Multimodus creates gear with the serial number and month of a code', async ({ page, request }) => {
    const typeId = await createType(request, account)
    const code = '//B-200++234567-003++04/2022++4012345000023'
    await page.goto(`/#/o/${account.organization}/multi`)
    await page.getByRole('radio', { name: 'Anlegen' }).click()
    await page.getByRole('combobox', { name: /^Typ/ }).selectOption(String(typeId))
    const field = page.getByPlaceholder('Tag-ID scannen')
    await field.fill(code)
    await field.press('Enter')

    const entry = page.getByRole('list', { name: 'Scans, neueste zuerst' }).getByRole('listitem').first()
    await expect(entry).toContainText('Angelegt')
    await expect(entry).toContainText('SN 234567-003')
    const found = await request.get(`/api/materials?tag_id=${encodeURIComponent(code)}`, {
      headers: { Authorization: `Bearer ${account.token}`, 'X-Organization-ID': String(account.organization) },
    })
    const [piece] = (await found.json()) as { serial_number: string; production_date: string }[]
    expect(piece.serial_number).toBe('234567-003')
    expect(piece.production_date).toBe('2022-04')
  })

  test('new gear scanned by a SKYLOTEC code starts with its serial number and month', async ({ page, request }) => {
    await createType(request, account)
    const code = '//A-041++123456-001++10/2020++4012345000016'
    await page.goto(`${gearList(account)}?neu=${encodeURIComponent(code)}`)

    await expect(page.getByRole('heading', { name: 'Neues Material' })).toBeVisible()
    await expect(page.getByLabel('Tag-ID')).toHaveValue(code)
    await expect(page.getByLabel('Seriennummer')).toHaveValue('123456-001')
    await expect(page.getByText('Aus dem Herstellercode gelesen')).toBeVisible()
    await expect(page.getByLabel('Hergestellt')).toHaveValue('2020-10')
  })
})
