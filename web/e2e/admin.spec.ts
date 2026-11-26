// The instance admin area. Whether an account is an instance admin depends on
// the server's setup, so the tests take a fresh account and mark it as admin
// in its /me answer; the /admin endpoints are answered by the test.

import { expect, test, type Page } from '@playwright/test'
import { createAccount, signIn, type Account } from './helpers'

let account: Account

async function asAdmin(page: Page, level: 'full' | 'users', notice = '') {
  await page.route('**/api/me', async (route) => {
    const response = await route.fetch()
    const me = await response.json()
    await route.fulfill({ response, json: { ...me, admin_level: level, instance_notice: notice } })
  })
  await page.route('**/api/admin/platform-invitations', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        json: {
          id: 1,
          can_create_organizations: false,
          email: 'neu@example.test',
          note: '',
          created_by_name: account.name,
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 7 * 864e5).toISOString(),
          redeemed_by_name: '',
          status: 'open',
          token: 'tok123',
        },
      })
    } else {
      await route.fulfill({ json: [] })
    }
  })
  await page.route('**/api/admin/users*', (route) =>
    route.fulfill({
      json: [
        {
          id: 99,
          email: 'max@example.test',
          name: 'Max Muster',
          created_at: new Date().toISOString(),
          is_instance_admin: false,
          is_user_manager: false,
          can_create_organizations: true,
          max_organizations: null,
          organizations: 1,
          owned_organizations: 1,
          highest_role: 'owner',
        },
      ],
    }),
  )
}

test.beforeEach(async ({ request }) => {
  // The first user of an empty database becomes instance admin. Register a
  // throwaway account first, so the test account never is one.
  await createAccount(request)
  account = await createAccount(request)
})

test('without admin rights there is no menu entry and no access', async ({ page }) => {
  await signIn(page, account)
  await page.getByRole('button', { name: `Konto von ${account.name}` }).click()
  await expect(page.getByRole('menuitem', { name: 'Instanzverwaltung' })).toHaveCount(0)
  await page.goto('/#/admin')
  await expect(page.getByText('Kein Zugriff auf die Instanzverwaltung')).toBeVisible()
})

test('user managers see the users but not the settings', async ({ page }) => {
  await asAdmin(page, 'users', 'Wartung am Samstag')
  await signIn(page, account)
  await expect(page.getByText('Wartung am Samstag')).toBeVisible()
  await page.getByRole('button', { name: `Konto von ${account.name}` }).click()
  await page.getByRole('menuitem', { name: 'Instanzverwaltung' }).click()
  await expect(page.getByRole('link', { name: 'Einstellungen' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Nutzer' }).click()
  await page.getByRole('button', { name: 'Verwalten' }).click()
  await expect(page.getByRole('switch', { name: 'Instanz-Administrator' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Löschen' })).toHaveCount(0)
})

test('a platform invitation can be shared with a text or as a bare link', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await asAdmin(page, 'full')
  await signIn(page, account)
  await page.goto('/#/admin/einladungen')
  await page.getByRole('button', { name: 'Einladen' }).click()
  await page.getByRole('button', { name: 'Link erzeugen' }).click()
  await expect(page.getByLabel('Einladungstext')).toContainText('RackLog')
  await expect(page.getByText('#/plattform-einladung/tok123')).toBeVisible()
  await page.getByRole('button', { name: 'Nur Link kopieren' }).click()
  await expect(page.getByRole('button', { name: 'Link kopiert' })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('#/plattform-einladung/tok123')
})
