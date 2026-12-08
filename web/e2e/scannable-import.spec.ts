// The import page recognizes an inventory export of Scannable, shows a dry
// run and imports it with types, collections, serial numbers and the latest
// inspection. A serial number typed into the search then opens its piece.

import { expect, test } from '@playwright/test'
import { createAccount, gearList, signIn, unique, type Account } from './helpers'

const HEADER =
  'Serial Number,Status,Batch Number,Alternative ID,Item,ID,Link,Product,Variant,Part Number,Product Category,' +
  'Manufacturer,NFC Aliases,Other Aliases,Folder,Labels,Assigned To,SWL,Certification,Purchase Order,' +
  'Date of Manufacture,Date of First Use,Expiry Date,Added To Inventory,Latest Inspection Result,' +
  'Latest Inspection Date,Inspected By,Next Inspection Due,Inspection Notes'

let account: Account

test.beforeEach(async ({ page, request }) => {
  account = await createAccount(request)
  await signIn(page, account)
})

test('a Scannable export is previewed, imported and found by serial number', async ({ page }) => {
  const serial = unique('SN').toUpperCase()
  const id = unique('e2e').replaceAll('-', '')
  const rows = [
    `${serial},Safe,0219,HMS Probe,Probe-Karabiner (PK1),${id}a,,Probe-Karabiner,Probe-Karabiner,PK1,Carabiners / Connectors,Probewerk,,,,Probelager,,,EN 362,,2023-03-01,,,2026-11-01,Passed,2026-11-01,Erika Muster,,`,
    `,Expired,,,Probe-Karabiner (PK1),${id}b,,Probe-Karabiner,Probe-Karabiner,PK1,Carabiners / Connectors,Probewerk,,,,Probelager,,,,,2015-03-01,,2025-03-01,2026-11-01,Passed,2026-11-01,,,`,
    `,,,,Probe-Seil 30m,${id}c,,,,,Ropes - Low Stretch,Probewerk,,,,,,,,,,,,2026-11-01,No Result,,,,`,
  ]
  const file = '\uFEFF' + [HEADER, ...rows].join('\n') + '\n'

  // A new organization has no types yet; a Scannable export brings its own.
  await page.goto(`/#/o/${account.organization}/import`)
  await page.getByLabel('CSV-Datei').setInputFiles({
    name: 'scannable-inventory.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(file),
  })

  await expect(page.getByText('Scannable-Export erkannt')).toBeVisible()
  // Type and day of recording are for own lists only.
  await expect(page.getByLabel('Materialtyp')).toHaveCount(0)
  await expect(page.getByLabel('Erfassungsdatum')).toHaveCount(0)
  await expect(page.getByText('3 Teile werden importiert · 1 mit Seriennummer')).toBeVisible()
  await expect(page.getByText('neu: Probelager')).toBeVisible()
  await expect(page.getByText(/In Scannable abgelaufen/)).toBeVisible()
  await expect(page.getByText(/Ohne Prüfergebnis in Scannable/)).toBeVisible()

  await page.getByRole('button', { name: '3 Teile importieren' }).click()
  await expect(page.getByRole('heading', { name: 'Ergebnis' })).toBeVisible()
  await expect(page.getByText('3 Teile importiert · 1 mit Seriennummer')).toBeVisible()

  // The serial number is no tag, but it opens the one piece that has it.
  await page.goto(gearList(account))
  const search = page.getByLabel('Material suchen')
  await search.fill(serial.toLowerCase())
  await search.press('Enter')
  await expect(page).toHaveURL(/\/material\/\d+$/)
  await expect(page.getByText(serial)).toBeVisible()
  await expect(page.getByText('Probelager').first()).toBeVisible()
  await expect(page.getByText(/geprüft von Erika Muster/)).toBeVisible()
})
