// Swapping the tag of a piece of gear in its own dialog, and opening gear
// from the list stored on the device before the server has answered.

import { expect, test } from '@playwright/test'
import { createAccount, createGear, createType, gearList, gearPage, getGear, signIn, type Account, type Gear } from './helpers'

let account: Account
let gear: Gear
let other: Gear

test.beforeEach(async ({ page, request }) => {
  account = await createAccount(request)
  const type = await createType(request, account)
  gear = await createGear(request, account, type)
  other = await createGear(request, account, type)
  await signIn(page, account)
})

test('the tag is swapped in a dialog of its own', async ({ page, request }) => {
  await page.goto(gearPage(account, gear))
  await expect(page.getByRole('heading', { name: gear.tag })).toBeVisible()
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click()
  await page.getByRole('menuitem', { name: 'Tag wechseln' }).click()

  const dialog = page.getByRole('dialog', { name: 'Tag wechseln' })
  await expect(dialog.getByText(`Bisher: ${gear.tag}`)).toBeVisible()
  const swap = dialog.getByRole('button', { name: 'Wechseln' })
  await expect(swap).toBeDisabled()

  // The tag of other gear is refused and nothing changes.
  await dialog.getByLabel('Neuer Tag').fill(other.tag)
  await swap.click()
  await expect(dialog.getByText('Dieser Tag gehört schon zu anderem Material.')).toBeVisible()

  const next = `${gear.tag}-NEU`
  await dialog.getByLabel('Neuer Tag').fill(next)
  await swap.click()
  await expect(page.getByText(`Tag gewechselt: ${next}`)).toBeVisible()
  await expect(page.getByRole('heading', { name: next })).toBeVisible()

  const stored = (await getGear(request, account, gear.id)) as unknown as { tag_id: string; checks: unknown[] }
  expect(stored.tag_id).toBe(next)
  expect(stored.checks).toHaveLength(2)
})

test('gear on the device shows before the server answers', async ({ page }) => {
  // Opening the list stores the gear on the device.
  await page.goto(gearList(account))
  await expect(page.getByText(gear.tag).first()).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          new Promise<number>((resolve) => {
            const open = indexedDB.open('racklog-offline')
            open.onsuccess = () => {
              const get = open.result.transaction('gear').objectStore('gear').get(id)
              get.onsuccess = () => resolve((get.result as { items: unknown[] } | undefined)?.items.length ?? -1)
            }
          }),
        account.organization,
      ),
    )
    .toBe(2)

  // A server that takes its time with the page of the gear.
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(`**/api/materials/${gear.id}`, async (route) => {
    await held
    await route.continue()
  })
  await page.goto(gearPage(account, gear))
  await expect(page.getByRole('heading', { name: gear.tag })).toBeVisible()
  await expect(page.getByText('Ohne Verbindung ist von diesem Material')).toHaveCount(0)
  release()
  await expect(page.getByText('1 Prüfung')).toBeVisible()
})
