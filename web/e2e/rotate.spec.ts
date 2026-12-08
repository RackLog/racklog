// Turning the phone swaps the navigation bar for the rail. What is open at
// that moment stays open: a running scan, and a dialog with what was typed.

import { expect, test } from '@playwright/test'
import { createAccount, createGear, createType, gearList, gearPage, signIn, type Account, type Gear } from './helpers'

const landscape = { width: 915, height: 412 }

let account: Account
let gear: Gear

test.beforeEach(async ({ page, request }) => {
  account = await createAccount(request)
  gear = await createGear(request, account, await createType(request, account))
  await signIn(page, account)
})

test('a scan stays open when the phone is turned', async ({ page }) => {
  await page.goto(gearList(account))
  await page.getByRole('button', { name: 'Scannen', exact: true }).click()
  const scan = page.getByRole('dialog', { name: 'Code scannen' })
  await expect(scan).toBeVisible()

  await page.setViewportSize(landscape)
  await expect(page.getByRole('navigation', { name: 'Bereiche' })).toBeVisible()
  await expect(scan).toBeVisible()
})

test('a dialog keeps what was typed when the phone is turned', async ({ page }) => {
  await page.goto(gearPage(account, gear))
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click()
  await page.getByRole('menuitem', { name: 'Tag wechseln' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tag wechseln' })
  await dialog.getByLabel('Neuer Tag').fill('HALB-GETIPPT')

  await page.setViewportSize(landscape)
  await expect(dialog.getByLabel('Neuer Tag')).toHaveValue('HALB-GETIPPT')
})

test('marking text past the edge of a dialog does not close it, a click beside it does', async ({ page }) => {
  await page.goto(gearPage(account, gear))
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click()
  await page.getByRole('menuitem', { name: 'Tag wechseln' }).click()
  const dialog = page.getByRole('dialog', { name: 'Tag wechseln' })
  const heading = (await dialog.getByRole('heading', { name: 'Tag wechseln' }).boundingBox())!

  // Pressed on the title, let go on the backdrop above the sheet.
  await page.mouse.move(heading.x + 10, heading.y + heading.height / 2)
  await page.mouse.down()
  await page.mouse.move(20, 20, { steps: 5 })
  await page.mouse.up()
  await expect(dialog).toBeVisible()

  await page.mouse.click(20, 20)
  await expect(dialog).toBeHidden()
})

test('buttons beside a field are as tall as the field and level with it', async ({ page }) => {
  await page.goto(`${gearList(account)}?neu=NEUES-TEIL-0001`)
  const form = page.getByRole('dialog')
  // Measured again until the dialog has come in: while it scales or slides
  // in, the boxes taken one after the other do not match.
  const level = async (field: string, button: string) => {
    const offset = async (key: 'y' | 'height') => {
      const a = (await form.locator(field).boundingBox())!
      const b = (await form.getByRole('button', { name: button }).boundingBox())!
      return Math.abs(a[key] - b[key])
    }
    await expect.poll(() => offset('y'), { message: `${button}: top` }).toBeLessThanOrEqual(1)
    await expect.poll(() => offset('height'), { message: `${button}: height` }).toBeLessThanOrEqual(1)
  }
  await expect(form.locator('.tag-field input')).toBeVisible()
  await form.evaluate((dialog) =>
    Promise.all(
      dialog
        .getAnimations({ subtree: true })
        .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  )
  await level('.tag-field input', 'Code scannen')
  await level('.gear-field-with-action select', 'Typ anlegen')
})
