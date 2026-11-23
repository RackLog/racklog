import { expect, test } from '@playwright/test'
import { createAccount, createGear, createType, gearList, signIn } from './helpers'

// Desktop width: the gear list is the left pane of the list + detail layout.
test.use({ viewport: { width: 1400, height: 800 }, isMobile: false, hasTouch: false })

test('the list pane scrolls when the gear does not fit', async ({ page, request }) => {
  const account = await createAccount(request)
  const type = await createType(request, account)
  for (let i = 0; i < 20; i++) await createGear(request, account, type)
  await signIn(page, account)
  await page.goto(`${gearList(account)}?ueberfaellig=1`)

  const pane = page.locator('.gear-list.is-split')
  await expect(pane.locator('.gear-lines > li')).toHaveCount(20)
  await page.mouse.move(300, 600)
  await page.mouse.wheel(0, 400)
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await expect(pane.locator('.gear-lines > li').last()).toBeAttached()
  await pane.locator('.gear-lines > li').last().scrollIntoViewIfNeeded()
  await expect(pane.locator('.gear-lines > li').last()).toBeInViewport()
})
