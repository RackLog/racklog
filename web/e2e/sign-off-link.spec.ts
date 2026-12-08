// An external inspector signs off inspections through a one-time link, on a
// phone and without an account: they see what they sign off, cannot send
// without a signature, sign with the finger, and the link works only once.

import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { createAccount, createGear, createType, unique, type Account } from './helpers'

async function call<T>(
  request: APIRequestContext,
  account: Account,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await request.fetch(`/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${account.token}`,
      'X-Organization-ID': String(account.organization),
    },
    data: body,
  })
  const text = await response.text()
  if (!response.ok()) throw new Error(`${method} ${path}: ${response.status()} ${text}`)
  return JSON.parse(text) as T
}

/** Draws a line through the points, given as shares of the field's width and height. */
async function drawWithMouse(page: Page, pad: Locator, points: [number, number][]): Promise<void> {
  await pad.scrollIntoViewIfNeeded()
  const box = await pad.boundingBox()
  if (!box) throw new Error('the signature field has no box')
  const at = ([x, y]: [number, number]) => [box.x + x * box.width, box.y + y * box.height] as const
  await page.mouse.move(...at(points[0]))
  await page.mouse.down()
  for (const point of points.slice(1)) await page.mouse.move(...at(point), { steps: 10 })
  await page.mouse.up()
}

test('an external inspector signs off through the link, once', async ({ page, request }) => {
  const account = await createAccount(request)
  const typeName = unique('Auffanggurt')
  const type = await createType(request, account, typeName)
  // Its only inspection is on 2025-01-10, inside the range below.
  const gear = await createGear(request, account, type)
  const signOff = await call<{ id: number; token: string }>(request, account, 'POST', '/sign-offs', {
    start_date: '2025-01-01',
    end_date: '2025-01-31',
    title: 'Abnahme Januar',
  })
  expect(signOff.token).toBeTruthy()

  // The page fixture shares nothing with the request fixture: nobody is signed in here.
  await page.goto(`/#/abnahme/${signOff.token}`)
  const pad = page.getByRole('img', { name: 'Unterschrift', exact: true })
  const submit = page.getByRole('button', { name: 'Abzeichnen' })

  await test.step('what is signed off', async () => {
    await expect(page.getByRole('heading', { name: 'Abnahme Januar' })).toBeVisible()
    await expect(page.getByText('01.01.2025 – 31.01.2025')).toBeVisible()
    await expect(page.getByText(account.name, { exact: true })).toBeVisible()
    const items = page.getByRole('list', { name: 'Prüfungen' }).getByRole('listitem')
    await expect(items).toHaveCount(1)
    await expect(items.first()).toContainText(gear.tag)
    await expect(items.first()).toContainText(typeName)
    await expect(items.first()).toContainText('Bestanden')
  })

  await test.step('no sign-off without a signature', async () => {
    await page.getByLabel('Name').fill('Max Muster')
    await page.getByLabel('Qualifikation').fill('Sachkundiger für PSA gegen Absturz')
    await expect(submit).toBeDisabled()
    await expect(page.getByText('Zum Abzeichnen fehlt noch deine Unterschrift.')).toBeVisible()
  })

  await test.step('a finger draws without scrolling the page', async () => {
    await pad.scrollIntoViewIfNeeded()
    const box = await pad.boundingBox()
    if (!box) throw new Error('the signature field has no box')
    const scrolled = await page.evaluate(() => window.scrollY)
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: box.x + x * box.width, y: box.y + y * box.height }],
      })
    await touch('touchStart', 0.2, 0.8)
    for (let step = 1; step <= 10; step++) await touch('touchMove', 0.2 + step * 0.03, 0.8 - step * 0.06)
    await touch('touchEnd', 0, 0)
    expect(await page.evaluate(() => window.scrollY)).toBe(scrolled)
    expect((await pad.boundingBox())?.y).toBe(box.y)
    await expect(pad.locator('polyline')).toHaveCount(1)
    await expect(submit).toBeEnabled()

    // Start again: "Löschen" empties the field.
    await page.getByRole('button', { name: 'Löschen' }).click()
    await expect(pad.locator('polyline')).toHaveCount(0)
    await expect(submit).toBeDisabled()
  })

  await test.step('sign with the mouse and send', async () => {
    // The second line runs out of the field on the right; the part inside stays.
    await drawWithMouse(page, pad, [
      [0.1, 0.7],
      [0.3, 0.3],
      [0.5, 0.7],
    ])
    await drawWithMouse(page, pad, [
      [0.6, 0.5],
      [1.3, 0.5],
    ])
    await expect(pad.locator('polyline')).toHaveCount(2)
    await expect(submit).toBeEnabled()
    await submit.click()
    await expect(page.getByRole('heading', { name: 'Abgezeichnet' })).toBeVisible()
    await expect(page.getByText(/Max Muster hat am .* abgezeichnet/)).toBeVisible()
  })

  await test.step('the server stored who signed', async () => {
    const stored = await call<{ signed_at?: string; signer_name?: string; signer_qualification?: string }>(
      request,
      account,
      'GET',
      `/sign-offs/${signOff.id}`,
    )
    expect(stored.signed_at).toBeTruthy()
    expect(stored.signer_name).toBe('Max Muster')
    expect(stored.signer_qualification).toBe('Sachkundiger für PSA gegen Absturz')
  })

  await test.step('the link works only once', async () => {
    await page.reload()
    await expect(page.getByText(/Dieser Link gilt nicht mehr/)).toBeVisible()
  })

  await test.step('an unknown link does not work either', async () => {
    const token = unique('unbekannt')
    const lookup = page.waitForResponse((response) => response.url().includes(`token=${token}`))
    await page.goto(`/#/abnahme/${token}`)
    expect((await lookup).status()).toBe(404)
    await expect(page.getByText(/Dieser Link gilt nicht mehr/)).toBeVisible()
  })
})
