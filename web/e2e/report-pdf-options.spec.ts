// The PDF report: an organization's logo from the settings, and the choice of
// columns, notes and signature in the Auswertung, kept on the device.

import { expect, test } from '@playwright/test'
import { createAccount, createGear, createType, signIn } from './helpers'

// A blue PNG of 48 × 16 pixels.
const LOGO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAADAAAAAQCAYAAABQrvyxAAAAOElEQVR4nO3PMQ0AAAjAMJRgEL/YAREcC8mO/V1k9XwuaIADNMABGuAADXCABjhAAxygAQ7QgGsLyV4aajAKf5AAAAAASUVORK5CYII=',
  'base64',
)

test('a logo for the reports, and columns, notes and signature of the PDF', async ({ page, request }, testInfo) => {
  const account = await createAccount(request)
  const type = await createType(request, account)
  await createGear(request, account, type, true)

  await page.setViewportSize({ width: 375, height: 740 })
  await signIn(page, account)

  await test.step('the logo is picked in the settings and saved at once', async () => {
    await page.goto(`/#/o/${account.organization}/einstellungen`)
    await expect(page.getByText('Kein Logo')).toBeVisible()
    await page.getByLabel('Logo wählen').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: LOGO })
    await expect(page.getByText('Logo gespeichert.')).toBeVisible()
    const logo = page.getByRole('img', { name: 'Logo der Organisation' })
    await expect(logo).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('settings-logo.png'), fullPage: true })

    // From the server after a reload.
    await page.reload()
    await expect(logo).toBeVisible()
    expect(await logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(48)
  })

  await test.step('removed again', async () => {
    await page.getByRole('button', { name: 'Entfernen' }).click()
    await expect(page.getByText('Logo entfernt.')).toBeVisible()
    await expect(page.getByText('Kein Logo')).toBeVisible()
    await page.reload()
    await expect(page.getByText('Kein Logo')).toBeVisible()
  })

  await page.goto(`/#/o/${account.organization}/auswertung`)
  const note = page.locator('.report-pdf-note')

  await test.step('the options of the PDF, in a dialog', async () => {
    await expect(note).toHaveText(/^Im PDF: Prüfungen, offene Teile und Instandsetzungen, alle Typen\.$/)
    await page.getByRole('button', { name: 'PDF-Optionen' }).click()
    const dialog = page.getByRole('dialog', { name: 'PDF-Optionen' })
    await expect(dialog.getByRole('button', { name: 'Standard' })).toBeDisabled()
    await dialog.getByLabel('Name', { exact: true }).uncheck()
    await dialog.getByLabel('Prüfer/in').check()
    await dialog.getByLabel('Unterschrift').uncheck()
    await page.waitForTimeout(600)
    await page.screenshot({ path: testInfo.outputPath('pdf-options.png') })
    await dialog.getByRole('button', { name: 'Fertig' }).click()
    await expect(note).toContainText('Spalten: Tag-ID, Typ, Datum, Ergebnis und Prüfer/in, ohne Unterschrift.')

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
  })

  await test.step('the PDF follows them', async () => {
    const asked = page.waitForRequest((r) => r.url().includes('/api/export/pdf'))
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'PDF', exact: true }).click()
    const url = new URL((await asked).url())
    expect(url.searchParams.get('columns')).toBe('tag,type,date,result,inspector')
    expect(url.searchParams.get('signature')).toBe('off')
    expect(url.searchParams.has('notes')).toBe(false)
    await download
  })

  await test.step('kept on the device, and back to the standard', async () => {
    await page.reload()
    await expect(note).toContainText('Spalten: Tag-ID, Typ, Datum, Ergebnis und Prüfer/in, ohne Unterschrift.')
    await page.getByRole('button', { name: 'PDF-Optionen' }).click()
    const dialog = page.getByRole('dialog', { name: 'PDF-Optionen' })
    // The last column cannot be switched off.
    for (const column of ['Tag-ID', 'Typ', 'Datum', 'Ergebnis']) await dialog.getByLabel(column, { exact: true }).uncheck()
    await expect(dialog.getByLabel('Prüfer/in')).toBeDisabled()
    await dialog.getByRole('button', { name: 'Standard' }).click()
    await dialog.getByRole('button', { name: 'Fertig' }).click()
    await expect(note).toHaveText(/^Im PDF: Prüfungen, offene Teile und Instandsetzungen, alle Typen\.$/)

    const asked = page.waitForRequest((r) => r.url().includes('/api/export/pdf'))
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'PDF', exact: true }).click()
    const url = new URL((await asked).url())
    expect(url.searchParams.has('columns')).toBe(false)
    expect(url.searchParams.has('signature')).toBe(false)
    await download
  })
})
