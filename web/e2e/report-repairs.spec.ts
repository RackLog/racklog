// The Auswertung counts the repairs per piece of gear by material type, with
// the parts they replaced, and marks a piece repaired far more often than the
// others of its type. The single inspections name the replaced parts too.
// "Gesamt" reaches back to the first inspection, and the PDF holds the repairs.

import { expect, test, type APIRequestContext } from '@playwright/test'
import { createAccount, createGear, signIn, unique, type Account } from './helpers'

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

test('repairs by type, with parts and the piece that stands out', async ({ page, request }, testInfo) => {
  const account = await createAccount(request)
  const typeName = unique('Sicherungsgerät')
  const type = await post<{ id: number; parts: { id: number; name: string }[] }>(request, account, '/material-types', {
    name: typeName,
    check_interval_days: 365,
    parts: [{ name: 'Seil' }, { name: 'Bremsnocke' }],
  })
  const id = (name: string) => {
    const part = type.parts.find((p) => p.name === name)
    if (!part) throw new Error(`no part ${name}`)
    return part.id
  }
  const often = await createGear(request, account, type.id)
  const once = await createGear(request, account, type.id)
  const never = await createGear(request, account, type.id)
  const repair = (gearId: number, parts: string[], note?: string) =>
    post(request, account, `/materials/${gearId}/checks`, { result: 'Passed', repair: true, parts: parts.map(id), note })

  // Three repairs on one piece, the newest replacing two parts; one plain repair on another.
  await repair(often.id, [], 'Gereinigt')
  await repair(often.id, ['Seil'])
  await repair(often.id, ['Seil', 'Bremsnocke'])
  await repair(once.id, [], 'Nur geölt')

  await page.setViewportSize({ width: 375, height: 740 })
  await signIn(page, account)
  await page.goto(`/#/o/${account.organization}/auswertung`)

  const section = page.getByRole('region', { name: /Instandsetzungen/ })
  const lines = section.getByRole('list', { name: `Instandsetzungen ${typeName}` }).getByRole('listitem')

  await test.step('the repairs of the type, most repaired first', async () => {
    await expect(section.getByRole('heading', { name: new RegExp(typeName) })).toContainText(
      '4 Instandsetzungen an 2 von 3 Geräten',
    )
    await expect(lines).toHaveCount(2)
    await expect(lines.nth(0)).toContainText(often.tag)
    await expect(lines.nth(0)).toContainText('3 Instandsetzungen')
    await expect(lines.nth(0)).toContainText('zuletzt')
    await expect(lines.nth(0)).toContainText('Seil 2-mal, Bremsnocke 1-mal')
    await expect(lines.nth(0)).toContainText('Auffällig')
    await expect(lines.nth(1)).toContainText(once.tag)
    await expect(lines.nth(1)).toContainText('1 Instandsetzung')
    await expect(lines.nth(1)).not.toContainText('Auffällig')
    await expect(lines.nth(1)).not.toContainText('-mal')
    await expect(section).not.toContainText(never.tag)
    await expect(lines.nth(0).getByRole('link')).toBeVisible()
  })

  await test.step('the single inspections name the replaced parts', async () => {
    const checks = page.getByRole('list', { name: 'Prüfungen, neueste zuerst' })
    await expect(checks.getByRole('listitem').filter({ hasText: often.tag })).toContainText(
      'Getauscht: Seil, Bremsnocke',
    )
    await expect(checks.getByRole('listitem').filter({ hasText: once.tag })).not.toContainText('Getauscht')
    await expect(checks.getByRole('listitem').filter({ hasText: once.tag })).toContainText('Nur geölt')
  })

  await test.step('nothing is wider than the phone', async () => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await section.screenshot({ path: testInfo.outputPath('auswertung-repairs.png') })
  })

  await test.step('the chip hides the repairs, on the page and in the PDF', async () => {
    await page.getByRole('button', { name: 'Instandsetzungen', exact: true }).click()
    await expect(section).toHaveCount(0)
    await expect(page.getByText('Im PDF: Prüfungen und offene Teile, alle Typen.')).toBeVisible()
    await page.reload()
    await expect(page.getByRole('list', { name: 'Prüfungen, neueste zuerst' })).toBeVisible()
    await expect(section).toHaveCount(0)
    await page.getByRole('button', { name: 'Instandsetzungen', exact: true }).click()
    await expect(lines).toHaveCount(2)
  })
})

test('a type without repairs in the range says so', async ({ page, request }) => {
  const account = await createAccount(request)
  const type = await post<{ id: number }>(request, account, '/material-types', {
    name: unique('Typ'),
    check_interval_days: 365,
  })
  await createGear(request, account, type.id, true)
  await signIn(page, account)
  await page.goto(`/#/o/${account.organization}/auswertung`)
  await expect(page.getByRole('region', { name: /Instandsetzungen/ })).toContainText('Keine Instandsetzungen im Zeitraum.')
})

test('"Gesamt" takes in repairs from before the range, and the PDF holds them', async ({ page, request }) => {
  const account = await createAccount(request)
  const type = await post<{ id: number }>(request, account, '/material-types', {
    name: unique('Sicherungsgerät'),
    check_interval_days: 365,
  })
  // Its first inspection is on 2025-01-10, see createGear.
  const gear = await createGear(request, account, type.id)
  const before = new Date()
  before.setDate(before.getDate() - 60)
  // A date without a time of day is stored as it is.
  const day = before.toISOString().slice(0, 10)
  await post(request, account, `/materials/${gear.id}/checks`, { result: 'Passed', repair: true, note: 'Alt', date: day })

  await signIn(page, account)
  await page.goto(`/#/o/${account.organization}/auswertung`)
  const section = page.getByRole('region', { name: /Instandsetzungen/ })
  const whole = page.getByRole('group', { name: 'Zeitraum' }).getByRole('button', { name: 'Gesamt' })

  await test.step('the last 30 days miss the repair', async () => {
    await expect(section).toContainText('Keine Instandsetzungen im Zeitraum.')
    await expect(whole).toHaveAttribute('aria-pressed', 'false')
  })

  await test.step('"Gesamt" goes back to the first inspection', async () => {
    await whole.click()
    await expect(whole).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByLabel('Von', { exact: true })).toHaveValue('2025-01-10')
    await expect(section.getByRole('listitem')).toHaveCount(1)
    await expect(section).toContainText(gear.tag)
    await expect(section).toContainText('1 Instandsetzung')
  })

  await test.step('the PDF holds the repairs', async () => {
    await expect(page.getByText('Im PDF: Prüfungen, offene Teile und Instandsetzungen, alle Typen.')).toBeVisible()
    const asked = page.waitForRequest((r) => r.url().includes('/api/export/pdf'))
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'PDF', exact: true }).click()
    const url = new URL((await asked).url())
    expect(url.searchParams.get('sections')).toBe('checked,open,repairs')
    expect(url.searchParams.get('start_date')).toBe('2025-01-10')
    expect((await download).suggestedFilename()).toBe('PSA-Prüfbericht.pdf')
  })

  await test.step('repairs alone are enough for the PDF', async () => {
    await page.getByRole('button', { name: 'Prüfungen', exact: true }).click()
    await page.getByRole('button', { name: 'Offene Teile', exact: true }).click()
    await expect(page.getByText('Im PDF: Instandsetzungen, alle Typen.')).toBeVisible()
    const asked = page.waitForRequest((r) => r.url().includes('/api/export/pdf'))
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'PDF', exact: true }).click()
    expect(new URL((await asked).url()).searchParams.get('sections')).toBe('repairs')
    expect((await download).suggestedFilename()).toBe('PSA-Prüfbericht.pdf')
  })
})
