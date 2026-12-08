// The page for visitors who are not signed in: sign-in and registration
// beside what RackLog is, with the link to the source on GitHub.

import { expect, test } from '@playwright/test'
import { createAccount, PASSWORD, unique } from './helpers'

test('the landing page combines the login with infos and the GitHub link', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible()
  await expect(page.getByLabel('E-Mail-Adresse')).toBeVisible()
  await expect(page.getByRole('heading', { name: /PSA-Verwaltung/ })).toBeVisible()
  await expect(page.getByText('Selbst betreiben.', { exact: false })).toBeVisible()
  await expect(page.getByText('Source-available.', { exact: false })).toBeVisible()
  const github = page.getByRole('link', { name: 'GitHub' })
  await expect(github).toHaveAttribute('href', 'https://github.com/RackLog/racklog')
  await expect(github).toHaveAttribute('target', '_blank')
})

test('signing in from the landing page still works', async ({ page, request }) => {
  const account = await createAccount(request)
  await page.goto('/')
  await page.getByLabel('E-Mail-Adresse').fill(account.email)
  await page.getByLabel('Passwort').fill(PASSWORD)
  await page.getByRole('button', { name: 'Anmelden' }).last().click()
  await expect(page.locator('.app-main')).toBeVisible()
})

test('a wrong password is reported on the landing page', async ({ page, request }) => {
  const account = await createAccount(request)
  await page.goto('/')
  await page.getByLabel('E-Mail-Adresse').fill(account.email)
  await page.getByLabel('Passwort').fill('falsch-falsch-falsch')
  await page.getByRole('button', { name: 'Anmelden' }).last().click()
  await expect(page.getByText('E-Mail-Adresse oder Passwort ist falsch.')).toBeVisible()
})

test('an unknown platform invitation link says so', async ({ page }) => {
  await page.goto(`/#/plattform-einladung/${unique('unbekannt')}`)
  await expect(page.getByText('Dieser Registrierungslink ist nicht mehr gültig.', { exact: false })).toBeVisible()
})

test('a platform invitation registers without an organization and lands on step 0', async ({ page }) => {
  // The platform invitation itself comes from the admin area (#/admin); the
  // lookup is answered here so the test does not need an instance admin.
  const token = unique('plattform')
  await page.route(`**/api/platform-invitations/lookup?token=${token}`, (route) =>
    route.fulfill({ json: { email: '', can_create_organizations: true, expires_at: '2099-01-01T00:00:00Z' } }),
  )
  let sent: Record<string, unknown> | null = null
  await page.route('**/api/register', async (route) => {
    sent = route.request().postDataJSON() as Record<string, unknown>
    await route.continue()
  })
  await page.goto(`/#/plattform-einladung/${token}`)
  await expect(page.getByText('Du bist zu RackLog eingeladen.', { exact: false })).toBeVisible()
  await expect(page.getByLabel('Name deiner Organisation')).toHaveCount(0)
  await page.getByLabel('Dein Name').fill('Pia Plattform')
  await page.getByLabel('E-Mail-Adresse').fill(`${unique('pia')}@example.test`)
  await page.getByLabel('Passwort').fill(PASSWORD)
  await page.getByRole('button', { name: 'Konto anlegen' }).last().click()
  await expect.poll(() => sent?.platform_invitation_token).toBe(token)
  expect(sent).not.toHaveProperty('organization_name')
})

test('an unknown password link says so and leads back', async ({ page }) => {
  await page.goto(`/#/passwort/${unique('unbekannt')}`)
  await expect(page.getByRole('heading', { name: 'Link nicht mehr gültig' })).toBeVisible()
  await page.getByRole('button', { name: 'Weiter zu RackLog' }).click()
  await expect(page.getByLabel('E-Mail-Adresse')).toBeVisible()
})

test('a password link sets a new password', async ({ page }) => {
  const token = unique('passwort')
  await page.route(`**/api/password-reset/lookup?token=${token}`, (route) =>
    route.fulfill({ json: { email: 'erika@example.test', name: 'Erika' } }),
  )
  await page.route('**/api/password-reset', (route) => route.fulfill({ status: 204 }))
  await page.goto(`/#/passwort/${token}`)
  await expect(page.getByRole('heading', { name: 'Passwort neu setzen' })).toBeVisible()
  await page.getByLabel('Neues Passwort').fill('Neues-Passwort-123')
  await page.getByLabel('Passwort wiederholen').fill('Anderes-Passwort')
  await expect(page.getByText('Die Passwörter stimmen nicht überein.')).toBeVisible()
  await page.getByLabel('Passwort wiederholen').fill('Neues-Passwort-123')
  await page.getByRole('button', { name: 'Passwort speichern' }).click()
  await expect(page.getByRole('heading', { name: 'Passwort gespeichert' })).toBeVisible()
})

test('the Impressum is linked from the landing page and readable without signing in', async ({ page }) => {
  // The text comes from the admin area; answered here so the test does not
  // change the settings of the installation.
  const text = 'Kletterverein Test e. V.\nMusterweg 1, 12345 Musterstadt\nkontakt@example.test\nhttps://example.test'
  await page.route('**/api/imprint', (route) => route.fulfill({ json: { imprint: text } }))
  await page.goto('/')
  await page.getByRole('link', { name: 'Impressum' }).click()
  await expect(page.getByRole('heading', { name: 'Impressum' })).toBeVisible()
  await expect(page.getByText('Musterweg 1, 12345 Musterstadt')).toBeVisible()
  await expect(page.getByRole('link', { name: 'kontakt@example.test' })).toHaveAttribute('href', 'mailto:kontakt@example.test')
  await expect(page.getByRole('link', { name: 'https://example.test' })).toHaveAttribute('target', '_blank')
  // Below it, the same on every installation: who develops RackLog.
  const about = page.getByRole('region', { name: 'Über RackLog' })
  await expect(about).toContainText('Mark Nilges (NitroTech)')
  await expect(about.getByRole('link', { name: 'Quellcode auf GitHub' })).toHaveAttribute('href', 'https://github.com/RackLog/racklog')
  await page.getByRole('button', { name: 'Zurück zu RackLog' }).click()
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible()
})

test('an Impressum that cannot be loaded is not passed off as missing', async ({ page }) => {
  await page.route('**/api/imprint', (route) => route.fulfill({ status: 429, body: 'too many requests' }))
  await page.goto('/#/impressum')
  await expect(page.getByText('Das Impressum konnte nicht geladen werden.', { exact: false })).toBeVisible()
  await expect(page.getByText('kein Impressum hinterlegt', { exact: false })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Über RackLog' })).toBeVisible()
})

test('without an Impressum there is no link', async ({ page }) => {
  await page.route('**/api/imprint', (route) => route.fulfill({ json: { imprint: '' } }))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Impressum' })).toHaveCount(0)
})
