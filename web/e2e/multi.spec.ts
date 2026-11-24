// The Multimodus records one inspection per scan. A scan costs one request
// that finds the gear and stores the inspection; when that request fails,
// the slower way takes over and still stores the inspection once.

import { expect, test, type Page } from '@playwright/test'
import { createAccount, createGear, createType, getGear, signIn, type Account, type Gear } from './helpers'

let account: Account
let gear: Gear

test.beforeEach(async ({ page, request }) => {
  account = await createAccount(request)
  gear = await createGear(request, account, await createType(request, account))
  await signIn(page, account)
  await page.goto(`/#/o/${account.organization}/multi`)
})

async function scan(page: Page, tag: string): Promise<void> {
  const field = page.getByPlaceholder('Tag-ID scannen')
  await field.fill(tag)
  await field.press('Enter')
}

const entries = (page: Page) => page.getByRole('list', { name: 'Scans, neueste zuerst' }).getByRole('listitem')

test('a scan is one request and one inspection', async ({ page, request }) => {
  const calls: string[] = []
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (url.pathname.startsWith('/api/') && r.method() !== 'OPTIONS') calls.push(`${r.method()} ${url.pathname}${url.search}`)
  })
  await expect(page.getByPlaceholder('Tag-ID scannen')).toBeVisible()
  calls.length = 0

  await scan(page, gear.tag)
  await expect(entries(page).first()).toContainText('Bestanden')
  expect(calls.filter((c) => c.includes('/materials') || c.includes('/scans'))).toEqual(['POST /api/scans'])
  expect((await getGear(request, account, gear.id)).checks).toHaveLength(2)

  await scan(page, 'GIBT-ES-NICHT')
  await expect(entries(page).first()).toContainText('Nicht gefunden')
})

test('when the scan request fails, the slower way stores the inspection once', async ({ page, request }) => {
  await page.route('**/api/scans', (route) => route.fulfill({ status: 500, body: 'broken' }))
  await scan(page, gear.tag)
  await expect(entries(page).first()).toContainText('Bestanden')
  expect((await getGear(request, account, gear.id)).checks).toHaveLength(2)
})

test('an inspection that only waits on the device is not shown as confirmed', async ({ page, request }) => {
  await page.route('**/api/scans', (route) => route.abort())
  await page.route('**/api/materials/*/checks', (route) => route.abort())
  await scan(page, gear.tag)

  const entry = entries(page).first()
  await expect(entry).toContainText('Nicht übertragen')
  await expect(entry).toContainText('nur auf diesem Gerät gespeichert')
  await expect(entry).toHaveClass(/is-warning/)
  await expect(entry).not.toContainText('Bestanden')
  expect((await getGear(request, account, gear.id)).checks).toHaveLength(1)
})
