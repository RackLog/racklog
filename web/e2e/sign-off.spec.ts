// A sign-off (Abnahme) of the report's choice: an inspector prepares a link
// with a QR code for an external inspector, withdraws it, prepares another
// and signs it with their own account. The signed one has a PDF, and the gear
// page says who signed off its last inspection.

import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { createAccount, createGear, createType, gearPage, signIn } from './helpers'

/** Draws a stroke across the signature field. */
async function sign(page: Page) {
  const pad = page.getByRole('dialog').getByRole('img', { name: 'Unterschrift' })
  await pad.scrollIntoViewIfNeeded()
  const box = (await pad.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.6)
  await page.mouse.down()
  for (let step = 1; step <= 12; step++) {
    await page.mouse.move(
      box.x + box.width * (0.15 + step * 0.055),
      box.y + box.height * (0.6 - Math.sin(step / 2) * 0.25),
    )
  }
  await page.mouse.up()
}

test('prepare, withdraw and sign off the inspections of the report', async ({ page, request }, testInfo) => {
  const account = await createAccount(request)
  const typeId = await createType(request, account)
  const gear = await createGear(request, account, typeId, true)

  await signIn(page, account)
  await page.goto(`/#/o/${account.organization}/auswertung`)

  const signOffs = page.getByRole('list', { name: 'Abnahmen, neueste zuerst' })
  const dialog = page.getByRole('dialog')

  await test.step('a link with a QR code for an external inspector', async () => {
    await expect(page.getByText('Noch keine Abnahme')).toBeVisible()
    await page.getByRole('button', { name: 'Abnahme', exact: true }).click()
    await expect(dialog).toContainText('PSA-Prüfbericht')
    await expect(dialog).toContainText('Alle Typen')
    await dialog.getByRole('button', { name: 'Link für externen Prüfer' }).click()

    await expect(dialog.getByRole('img', { name: 'QR-Code des Links' })).toBeVisible()
    await expect(dialog.locator('code')).toContainText('#/abnahme/')
    await expect(dialog).toContainText('Der Link gilt einmal und läuft am')
    await page.waitForTimeout(600)
    await page.screenshot({ path: testInfo.outputPath('abnahme-link.png') })
    await dialog.getByRole('button', { name: 'Fertig' }).click()
  })

  await test.step('the open sign-off is listed and can be withdrawn', async () => {
    await expect(signOffs.getByRole('listitem')).toHaveCount(1)
    await expect(signOffs).toContainText('Offen bis')
    await expect(signOffs).toContainText('1 Prüfung')
    await signOffs.getByRole('button', { name: 'Zurückziehen' }).click()
    const confirm = page.getByRole('dialog', { name: 'Abnahme zurückziehen?' })
    await confirm.getByRole('button', { name: 'Zurückziehen' }).click()
    await expect(signOffs).toHaveCount(0)
    await expect(page.getByText('Noch keine Abnahme')).toBeVisible()
  })

  await test.step('a second one, signed with the own account', async () => {
    await page.getByRole('button', { name: 'Abnahme', exact: true }).click()
    await dialog.getByRole('button', { name: 'Selbst abzeichnen' }).click()
    await sign(page)
    await dialog.getByRole('button', { name: 'Abzeichnen', exact: true }).click()
    await expect(dialog).toContainText(`Abgenommen von ${account.name}`)
    await dialog.getByRole('button', { name: 'Fertig' }).click()
  })

  await test.step('the signed one in the list, with its PDF', async () => {
    await expect(signOffs.getByRole('listitem')).toHaveCount(1)
    await expect(signOffs).toContainText(`Abgenommen von ${account.name} am`)
    await page.screenshot({ path: testInfo.outputPath('abnahmen.png'), fullPage: true })

    const download = page.waitForEvent('download')
    await signOffs.getByRole('button', { name: 'PDF', exact: true }).click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/\.pdf$/)
    const bytes = await readFile((await file.path())!)
    expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-')
  })

  await test.step('the gear page says who signed off', async () => {
    await page.goto(gearPage(account, gear))
    await expect(page.locator('.gear-status')).toContainText(`Abgenommen von ${account.name}`)
    await expect(page.getByRole('list', { name: 'Prüfungen, neueste zuerst' })).toContainText(
      `Abgenommen von ${account.name}`,
    )
  })
})
