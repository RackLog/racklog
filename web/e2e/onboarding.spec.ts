// The guided first-time setup of #5: create or join an organization, then
// collections, types and the first gear, one step per screen. Runs in the
// phone viewport of playwright.config.ts.

import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { createAccount, createType, PASSWORD, signIn, unique, type Account } from './helpers'

const auth = (account: Account) => ({
  Authorization: `Bearer ${account.token}`,
  'X-Organization-ID': String(account.organization),
})

/** Registers through the landing page, with an organization of one's own. */
async function registerWithOrganization(page: Page): Promise<string> {
  const organization = unique('Verein')
  await page.goto('/')
  await page.getByRole('radio', { name: 'Neues Konto' }).click()
  await page.getByLabel('Dein Name').fill('Nora Neu')
  await page.getByLabel('E-Mail-Adresse').fill(`${unique('neu')}@example.test`)
  await page.getByLabel('Passwort').fill(PASSWORD)
  await page.getByLabel('Name deiner Organisation').fill(organization)
  await page.getByRole('button', { name: 'Konto anlegen' }).last().click()
  return organization
}

async function inviteLink(request: APIRequestContext, account: Account, role: string): Promise<string> {
  const response = await request.post('/api/invitations', { headers: auth(account), data: { role } })
  expect(response.ok()).toBe(true)
  const { token } = (await response.json()) as { token: string }
  return token
}

test('a new user sets up collection, type and first gear, the form has the collection preset', async ({ page }) => {
  await registerWithOrganization(page)

  // Step 2: collections.
  await expect(page.getByText(/Schritt 2 von 5/)).toBeVisible()
  await expect(page).toHaveURL(/#\/o\/\d+\/start$/)
  await page.getByLabel('Name der Sammlung').fill('Kletterwald')
  await page.getByRole('button', { name: 'Hinzufügen' }).click()
  await expect(page.getByLabel('Angelegte Sammlungen').getByText('Kletterwald')).toBeVisible()
  await page.getByRole('button', { name: 'Weiter' }).click()

  // Step 3: types, here one of its own.
  await expect(page.getByText(/Schritt 3 von 5/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Weiter' })).toBeDisabled()
  await page.getByRole('button', { name: 'Eigener Typ' }).click()
  await page.getByRole('dialog').getByLabel('Name').fill('Seil')
  await page.getByRole('dialog').getByRole('button', { name: /Anlegen|Speichern/ }).click()
  await expect(page.getByLabel('Angelegte Materialtypen').getByText('Seil')).toBeVisible()
  await page.getByRole('button', { name: 'Weiter' }).click()

  // Step 4: the first gear, with collection and type preset.
  await expect(page.getByText(/Schritt 4 von 5/)).toBeVisible()
  await expect(page.getByText('Sammlung „Kletterwald“ und Typ „Seil“ sind schon ausgewählt.')).toBeVisible()
  await page.getByRole('button', { name: 'Erstes Teil erfassen' }).click()
  const form = page.getByRole('dialog')
  await expect(form.getByLabel('Sammlung')).toContainText('Kletterwald')
  await expect(form.getByLabel(/Materialtyp|Typ/).first()).toContainText('Seil')
  await form.getByLabel(/Tag/).first().fill(unique('TAG'))
  await form.getByRole('button', { name: /Anlegen|Speichern/ }).click()

  // Step 5: done, with the two next things.
  await expect(page.getByRole('heading', { name: 'Fertig eingerichtet' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Weiteres Material erfassen' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Leute einladen' })).toBeVisible()
})

test('collections can be skipped, and stay skipped in this browser', async ({ page }) => {
  await registerWithOrganization(page)
  await expect(page.getByText(/Schritt 2 von 5/)).toBeVisible()
  await page.getByRole('button', { name: 'Wir haben nur einen Bereich' }).click()
  await expect(page.getByText(/Schritt 3 von 5/)).toBeVisible()

  // Leaving and coming back starts at the types, not at the collections.
  await page.getByRole('button', { name: 'Später' }).click()
  await expect(page).toHaveURL(/\/uebersicht$/)
  const card = page.locator('.card', { hasText: 'Erste Schritte' })
  await expect(card.getByText('übersprungen')).toBeVisible()
  await card.getByRole('link', { name: 'Weiter einrichten' }).click()
  await expect(page.getByText(/Schritt 3 von 5/)).toBeVisible()
})

test('leaving after step 2 resumes at the right step, also from the checklist', async ({ page }) => {
  await registerWithOrganization(page)
  await page.getByLabel('Name der Sammlung').fill('Baumpflege')
  await page.getByRole('button', { name: 'Hinzufügen' }).click()
  await expect(page.getByLabel('Angelegte Sammlungen').getByText('Baumpflege')).toBeVisible()
  await page.getByRole('button', { name: 'Später' }).click()

  // The checklist lists collections first, done, and offers the flow again.
  const card = page.locator('.card', { hasText: 'Erste Schritte' })
  await expect(card.locator('.ov-step').first()).toContainText('Sammlungen anlegen')
  await expect(card.locator('.ov-step').first()).toHaveClass(/is-done/)

  // The state comes from the data: a reload, as on another device, resumes
  // at the types.
  await page.reload()
  await card.getByRole('link', { name: 'Weiter einrichten' }).click()
  await expect(page.getByText(/Schritt 3 von 5/)).toBeVisible()
})

test('the setup is not offered to an organization that has gear', async ({ page, request }) => {
  const account = await createAccount(request)
  await createType(request, account)
  const created = await request.post('/api/materials', {
    headers: auth(account),
    data: { tag_id: unique('TAG'), material_type_id: (await (await request.get('/api/material-types', { headers: auth(account) })).json())[0].id },
  })
  expect(created.ok()).toBe(true)
  await signIn(page, account)
  await page.goto(`/#/o/${account.organization}/start`)
  await expect(page).toHaveURL(/\/uebersicht$/)
})

const welcome = {
  inspector: { sentence: 'Du erfasst Material und trägst Prüfungen ein.', next: 'Erstes Teil scannen', url: '/material$', dialog: 'Neues Material' },
  viewer: { sentence: 'Du siehst Material und Prüfungen, änderst aber nichts.', next: 'Zur Übersicht', url: '/uebersicht$', dialog: '' },
}

for (const role of ['inspector', 'viewer'] as const) {
  test(`joining by invitation as ${role} greets with the role and its next step`, async ({ page, request }) => {
    const owner = await createAccount(request)
    const token = await inviteLink(request, owner, role)
    const joining = await createAccount(request)

    await signIn(page, joining)
    await page.goto(`/#/einladung/${token}`)
    await page.getByRole('button', { name: 'Beitreten' }).click()

    const expected = welcome[role]
    await expect(page.getByText(expected.sentence)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Erstes Teil scannen' })).toHaveCount(role === 'inspector' ? 1 : 0)
    await page.getByRole('button', { name: expected.next }).first().click()
    // "?neu=" opens the form for new gear and is then dropped from the URL.
    await expect(page).toHaveURL(new RegExp(`#/o/${owner.organization}${expected.url}`))
    if (expected.dialog) await expect(page.getByRole('dialog', { name: expected.dialog })).toBeVisible()
  })
}

test('where only an admin may create organizations, step 0 offers only joining', async ({ page, request }) => {
  const account = await createAccount(request)
  // Leave the organization's view: a user without organizations, on an
  // installation that does not let them create one.
  await page.route('**/api/me', async (route) => {
    const response = await route.fetch()
    const me = await response.json()
    await route.fulfill({ response, json: { ...me, organizations: [], can_create_organization: false } })
  })
  await signIn(page, account).catch(() => undefined)
  await page.goto('/#/organisationen')
  await expect(page.getByRole('heading', { name: 'Einer Organisation beitreten' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Eigene Organisation anlegen' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Organisation anlegen' })).toHaveCount(0)
  await expect(page.getByText('Neue Organisationen legt auf dieser Installation ein Administrator an.', { exact: false })).toBeVisible()
})

test('with the right to create, step 0 offers both ways', async ({ page, request }) => {
  const account = await createAccount(request)
  await page.route('**/api/me', async (route) => {
    const response = await route.fetch()
    const me = await response.json()
    await route.fulfill({ response, json: { ...me, organizations: [], can_create_organization: true } })
  })
  await signIn(page, account).catch(() => undefined)
  await page.goto('/#/organisationen')
  await expect(page.getByRole('heading', { name: 'Eigene Organisation anlegen' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Einer Organisation beitreten' })).toBeVisible()
})
