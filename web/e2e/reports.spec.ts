// The Auswertung shows an inspection round: what was inspected in the range
// and what is still open, by material type. The chosen types and parts apply
// to the page and to the PDF. One sign-in covers all of it, on a phone.

import { expect, test } from '@playwright/test'
import { createAccount, createGear, createType, signIn, unique } from './helpers'

test('open gear by type, a choice of types and parts, and the PDF for it', async ({ page, request }, testInfo) => {
  const account = await createAccount(request)
  const ropes = unique('Seil')
  const slings = unique('Schlinge')
  const ropeType = await createType(request, account, ropes)
  const slingType = await createType(request, account, slings)
  const openRope = await createGear(request, account, ropeType)
  const doneRope = await createGear(request, account, ropeType, true)
  const openSling = await createGear(request, account, slingType)

  await page.setViewportSize({ width: 375, height: 740 })
  await signIn(page, account)
  await page.goto(`/#/o/${account.organization}/auswertung`)

  const numbers = page.locator('.gear-numbers')
  const openList = page.getByRole('list', { name: 'Aktive Teile ohne Prüfung im Zeitraum' })
  const checkList = page.getByRole('list', { name: 'Prüfungen, neueste zuerst' })

  await test.step('the round as a whole', async () => {
    await expect(numbers).toContainText('1 geprüft')
    await expect(numbers).toContainText('2 offen')
    await expect(openList.getByRole('listitem')).toHaveCount(2)
    await expect(openList).toContainText(openRope.tag)
    await expect(openList).toContainText(openSling.tag)
    await expect(openList).not.toContainText(doneRope.tag)
    await expect(checkList).toContainText(doneRope.tag)

    const ropeRow = page.getByRole('row').filter({ hasText: ropes })
    await expect(ropeRow.getByRole('cell')).toHaveText(['1', '0', '1'])
    await expect(page.getByRole('row').filter({ hasText: slings }).getByRole('cell')).toHaveText(['0', '0', '1'])
  })

  await test.step('nothing is wider than the phone', async () => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    const table = await page.locator('.report-table-wrap').evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(table).toBeLessThanOrEqual(0)
    // The PDF button sits level with the title field beside it.
    const field = (await page.getByLabel('Titel des PDF-Berichts').boundingBox())!
    const button = (await page.getByRole('button', { name: 'PDF', exact: true }).boundingBox())!
    expect(Math.abs(field.y - button.y)).toBeLessThanOrEqual(1)
    expect(Math.abs(field.height - button.height)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: testInfo.outputPath('auswertung-all.png'), fullPage: true })
  })

  await test.step('one type, chosen in the dialog', async () => {
    await page.getByRole('button', { name: 'Materialtyp: Alle Typen' }).click()
    const dialog = page.getByRole('dialog', { name: 'Materialtypen' })
    await expect(dialog.getByRole('listitem').filter({ hasText: ropes })).toContainText('1 offen')
    // The sheet slides in; wait for it to rest before the picture.
    await page.waitForTimeout(600)
    await page.screenshot({ path: testInfo.outputPath('auswertung-types.png') })
    await dialog.getByLabel(slings).check()
    await dialog.getByRole('button', { name: 'Fertig' }).click()

    await expect(numbers).toContainText('0 geprüft')
    await expect(numbers).toContainText('1 offen')
    await expect(openList.getByRole('listitem')).toHaveCount(1)
    await expect(openList).toContainText(openSling.tag)
    await expect(page.getByRole('row').filter({ hasText: ropes })).toHaveCount(0)
    await expect(page.getByText('Keine Prüfungen im Zeitraum.')).toBeVisible()
  })

  await test.step('the PDF follows the choice', async () => {
    const asked = page.waitForRequest((r) => r.url().includes('/api/export/pdf'))
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'PDF', exact: true }).click()
    const url = new URL((await asked).url())
    expect(url.searchParams.get('types')).toBe(String(slingType))
    expect(url.searchParams.get('sections')).toBe('checked,open,repairs')
    expect((await download).suggestedFilename()).toBe('PSA-Prüfbericht.pdf')
  })

  await test.step('a type row narrows too, and the same row shows all again', async () => {
    await page.getByRole('button', { name: slings, exact: true }).click()
    await expect(openList.getByRole('listitem')).toHaveCount(2)
    await page.getByRole('button', { name: ropes, exact: true }).click()
    await expect(openList.getByRole('listitem')).toHaveCount(1)
    await expect(openList).toContainText(openRope.tag)
    await page.getByRole('button', { name: ropes, exact: true }).click()
    await expect(openList.getByRole('listitem')).toHaveCount(2)
  })

  await test.step('a part that is switched off stays off after a reload', async () => {
    await page.getByRole('button', { name: 'Prüfungen', exact: true }).click()
    await expect(checkList).toHaveCount(0)
    await expect(page.getByText('Im PDF: offene Teile und Instandsetzungen, alle Typen.')).toBeVisible()
    await page.reload()
    await expect(openList.getByRole('listitem')).toHaveCount(2)
    await expect(checkList).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('auswertung-open-only.png'), fullPage: true })
  })

  await test.step('an open piece leads to its page', async () => {
    await openList.getByRole('link').filter({ hasText: openRope.tag }).click()
    await expect(page.getByRole('heading', { name: openRope.tag })).toBeVisible()
  })
})
