// The gear search forgives case, separators and word order, and still opens
// the one piece whose tag was typed.

import { expect, test } from '@playwright/test'
import { createAccount, createGear, createType, gearList, signIn, type Account, type Gear } from './helpers'

let account: Account
let first: Gear
let second: Gear

test.beforeEach(async ({ page, request }) => {
  account = await createAccount(request)
  const type = await createType(request, account)
  first = await createGear(request, account, type)
  second = await createGear(request, account, type)
  await signIn(page, account)
  await page.goto(gearList(account))
  await expect(page.getByText(second.tag).first()).toBeVisible()
})

test('words in any order find the gear, whatever the case', async ({ page }) => {
  const [prefix, stamp, number] = second.tag.toLowerCase().split('-')
  await page.getByLabel('Material suchen').fill(`${stamp.slice(-6)}${number} ${prefix}`)
  await expect(page.getByText(first.tag)).toHaveCount(0)
  await expect(page.getByText(second.tag).first()).toBeVisible()
})

test('a tag typed without its separators opens the piece', async ({ page }) => {
  const search = page.getByLabel('Material suchen')
  await search.fill(first.tag.toLowerCase().replaceAll('-', ''))
  await search.press('Enter')
  await expect(page.getByRole('heading', { name: first.tag })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/material/${first.id}$`))
})
