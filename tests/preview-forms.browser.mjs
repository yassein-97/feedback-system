import assert from 'node:assert/strict'
import { test } from 'node:test'
import { credentials, withBrowserServer } from './browser-server.mjs'
import { publisher, publisherResponse } from './preview-fixture.mjs'

const formOrigin = 'https://customer.moovs.app'
const formUrl = formOrigin + '/fixture-booking/iframe'

async function shareFormProject(browser, origin, path, name) {
  const staff = await browser.newPage()
  await staff.goto(origin)
  const shared = await staff.evaluate(async ({ credentials, publisher, path, name }) => {
    async function post(path, body) {
      const response = await fetch('/api' + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      if (!response.ok) throw new Error(response.status + ': ' + await response.text())
      return response.json()
    }
    await post('/session', credentials)
    const { project } = await post('/projects', { name, previewUrl: publisher + path })
    const { token } = await post('/portfolios/' + project.portfolioId + '/share', {})
    return { portfolioId: project.portfolioId, token }
  }, { credentials, publisher, path, name })
  await staff.close()
  return origin + '/project/' + shared.portfolioId + '#' + shared.token
}

async function routeBookingProvider(page) {
  await page.route(formUrl, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><head><link rel="stylesheet" href="/booking.css" crossorigin="anonymous">
      <script type="module" src="/booking.js"></script></head><body><main></main></body>`,
  }))
  await page.route(formOrigin + '/booking.css', (route) => route.fulfill({
    contentType: 'text/css', body: 'main { color: rgb(18, 55, 94); }',
  }))
  await page.route(formOrigin + '/booking.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `document.querySelector('main').innerHTML = '<form><label>Pickup address <input></label></form>'`,
  }))
}

async function holdPreviewImage(page, shouldHold) {
  const image = Promise.withResolvers()
  await page.route(publisher + '/delayed-preview-image.svg', async (route) => {
    if (shouldHold(route.request().frame().url())) await image.promise
    const response = publisherResponse(new URL(route.request().url()))
    await route.fulfill({ contentType: response.headers.get('Content-Type'), body: await response.text() })
  })
  return image.resolve
}

test('the saved fallback renders the inline and sliding booking form with the original provider', { timeout: 60_000 }, () => withBrowserServer(async ({ browser, origin }) => {
  const shareUrl = await shareFormProject(browser, origin, '/form-review', 'Booking form regression')
  const guest = await browser.newPage()
  await guest.route(publisher + '/**', (route) => route.abort())
  const releaseImage = await holdPreviewImage(guest, (url) => url.startsWith(origin + '/previews/'))
  await guest.route(origin + '/review-bridge.js', (route) => route.abort())
  await routeBookingProvider(guest)
  const blockedRequests = []
  await guest.route('https://unapproved-forms.example.com/**', (route) => {
    blockedRequests.push(route.request().url())
    return route.abort()
  })
  await guest.goto(shareUrl)
  const [snapshot] = await Promise.all([
    guest.waitForResponse((response) => response.url().startsWith(origin) && /^\/previews\/import-[\w-]+\/$/.test(new URL(response.url()).pathname)),
    guest.getByRole('link', { name: 'Open review for Booking form regression', exact: true }).click(),
  ])
  const frameSources = (await snapshot.headerValue('content-security-policy')).split(';').map((item) => item.trim())
    .find((item) => item.startsWith('frame-src '))
  assert.equal(frameSources, 'frame-src ' + formOrigin)

  const preview = guest.frameLocator('iframe[title="Form Review preview"]')
  const embed = preview.locator('#contact_form_1 > iframe[title="Booking form"]')
  const bookingFrame = embed.contentFrame()
  const address = bookingFrame.getByLabel('Pickup address', { exact: true })
  await address.waitFor({ state: 'visible' })
  assert.equal(await bookingFrame.locator('main').evaluate((element) => getComputedStyle(element).color), 'rgb(18, 55, 94)')
  assert.equal(await address.evaluate(() => self.origin), formOrigin)

  const geometry = await embed.evaluate((element) => ({
    width: element.getBoundingClientRect().width,
    containerWidth: element.parentElement.getBoundingClientRect().width,
    minHeight: getComputedStyle(element).minHeight,
    pointerEvents: getComputedStyle(element).pointerEvents,
    inert: element.inert,
    sandbox: [...element.sandbox].sort(),
  }))
  assert.equal(geometry.width, geometry.containerWidth)
  assert.equal(geometry.minHeight, '480px')
  assert.ok(geometry.inert || geometry.pointerEvents === 'none', 'Booking forms should be display-only in review.')
  assert.deepEqual(geometry.sandbox, ['allow-same-origin', 'allow-scripts'])
  assert.equal(await embed.getAttribute('allowfullscreen'), null)
  const permissions = (await embed.getAttribute('allow')).split(';').map((item) => item.trim())
  assert.ok(permissions.includes("camera 'none'") && permissions.includes("microphone 'none'"))
  assert.equal(await preview.locator('iframe').count(), 1)
  assert.equal(await preview.locator('body').getAttribute('data-publisher-script-ran'), null)
  assert.deepEqual(blockedRequests, [])

  const opener = preview.getByRole('link', { name: 'Book from the side', exact: true })
  const drawer = preview.getByRole('dialog', { name: 'Booking form', exact: true })
  const browseMode = guest.getByRole('button', { name: 'Browse', exact: true })
  const commentMode = guest.getByRole('button', { name: 'Comment', exact: true })
  const comment = guest.getByRole('dialog', { name: 'New comment', exact: true })
  try {
    await opener.click({ timeout: 5000 })
    await comment.waitFor({ state: 'visible', timeout: 5000 })
    assert.equal(await opener.evaluate((element) => element.ownerDocument.readyState), 'interactive')
  } finally {
    releaseImage()
  }
  assert.equal(await drawer.isVisible(), false, 'Comment mode selects the trigger for feedback without opening the form.')
  await guest.keyboard.press('Escape')
  await comment.waitFor({ state: 'hidden' })
  await browseMode.click()

  async function openSlidingForm() {
    await opener.click()
    await drawer.waitFor({ state: 'visible' })
    const drawerEmbed = drawer.locator('iframe')
    assert.equal(await drawerEmbed.count(), 1, 'Reopening the drawer keeps a single form inside it.')
    const drawerAddress = drawerEmbed.contentFrame().getByLabel('Pickup address', { exact: true })
    await drawerAddress.waitFor({ state: 'visible' })
    assert.equal(await drawerEmbed.getAttribute('src'), formUrl)
    assert.equal(await drawerAddress.evaluate(() => self.origin), formOrigin)
    assert.equal(await drawerEmbed.getAttribute('sandbox'), await embed.getAttribute('sandbox'))
    assert.ok(await drawerEmbed.evaluate((element) => element.inert || getComputedStyle(element).pointerEvents === 'none'),
      'The sliding copy keeps the same display-only behavior as the inline form.')
    assert.ok(await drawer.evaluate(async (element) => {
      await Promise.allSettled(element.getAnimations().map((animation) => animation.finished))
      const rect = element.getBoundingClientRect()
      return rect.left >= -1 && Math.abs(rect.right - innerWidth) <= 2
    }), 'The sliding form fits the preview and opens from its right edge.')
  }

  await openSlidingForm()
  await drawer.getByRole('button', { name: 'Close form', exact: true }).click()
  await drawer.waitFor({ state: 'hidden' })
  assert.ok(await opener.evaluate((element) => element.ownerDocument.activeElement === element), 'Closing restores focus to the trigger.')

  await openSlidingForm()
  const desktopPreview = await guest.locator('iframe[title="Form Review preview"]').boundingBox()
  assert.ok(desktopPreview)
  await guest.mouse.click(desktopPreview.x + 10, desktopPreview.y + 10)
  await drawer.waitFor({ state: 'hidden' })

  await openSlidingForm()
  await commentMode.click()
  await drawer.waitFor({ state: 'hidden' })
  assert.equal(await commentMode.getAttribute('aria-pressed'), 'true')
  await browseMode.click()

  await guest.getByRole('button', { name: 'Mobile', exact: true }).click()
  await address.waitFor({ state: 'visible' })
  assert.ok(await embed.evaluate((element) => element.getBoundingClientRect().width < 400))
  await openSlidingForm()
  await guest.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  assert.ok(await opener.evaluate((element) => element.ownerDocument.activeElement === element), 'Escape restores focus to the trigger.')

  const desktopViewport = guest.viewportSize()
  const previewOptions = guest.getByRole('button', { name: 'Preview options', exact: true })
  await guest.setViewportSize({ width: 390, height: 510 })
  assert.equal(await previewOptions.count(), 0)
  await openSlidingForm()
  assert.ok(await drawer.evaluate((element) => {
    element.scrollTop = element.scrollHeight
    return element.scrollTop > 0 && element.scrollWidth <= element.clientWidth
  }), 'A short phone viewport can scroll the form vertically without horizontal overflow.')
  await drawer.getByRole('button', { name: 'Close form', exact: true }).click()
  await drawer.waitFor({ state: 'hidden' })

  await guest.setViewportSize(desktopViewport)
  await guest.getByRole('button', { name: 'Feedback', exact: true }).click()
  await guest.getByRole('region', { name: 'Review details', exact: true }).waitFor()
  assert.equal(await previewOptions.count(), 0)
  assert.equal(await guest.getByLabel('Preview source', { exact: true }).count(), 0)
  assert.equal(await guest.getByRole('link', { name: 'Open original page', exact: true }).count(), 0)
}, { serverImport: 'tests/preview-fixture.mjs', importOrigins: publisher }))

async function routePublisher(page) {
  await page.route(publisher + '/**', async (route) => {
    const response = publisherResponse(new URL(route.request().url()))
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    })
  })
}

test('the interactive client preview runs the publisher drawer and its configured Owl Carousel in isolation', { timeout: 120_000 }, () => withBrowserServer(async ({ browser, origin }) => {
  const shareUrl = await shareFormProject(browser, origin, '/publisher-widgets', 'Published widgets')
  const viewport = { width: 1280, height: 900 }
  const guest = await browser.newPage({ viewport })
  const original = await browser.newPage({ viewport })
  const unapprovedRequests = []
  await guest.route('https://unapproved-forms.example.com/**', (route) => {
    unapprovedRequests.push(route.request().url())
    return route.abort()
  })
  await original.route('https://unapproved-forms.example.com/**', (route) => route.abort())
  for (const page of [guest, original]) {
    await routePublisher(page)
    await routeBookingProvider(page)
  }
  const releaseImage = await holdPreviewImage(guest, (url) => url.startsWith('data:'))

  await original.goto(publisher + '/publisher-widgets')
  await guest.goto(shareUrl)
  await guest.getByRole('link', { name: 'Open review for Published widgets', exact: true }).click()
  const preview = guest.frameLocator('iframe[title="Publisher Widgets preview"]').frameLocator('iframe')
  await preview.locator('.owl-carousel.owl-loaded').waitFor()
  assert.equal(await preview.locator('body').evaluate(() => window.origin), 'null')
  assert.ok(await preview.locator('body').evaluate(() => {
    try { return !parent.document } catch (error) { return error.name === 'SecurityError' }
  }), 'The publisher document cannot read the surrounding review application.')

  const browseMode = guest.getByRole('button', { name: 'Browse', exact: true })
  await browseMode.click()
  const activeSlides = (page) => page.locator('.owl-item.active').allTextContents()
  assert.deepEqual(await activeSlides(original), ['Testimonial 1', 'Testimonial 2', 'Testimonial 3'])
  assert.deepEqual(await activeSlides(preview), await activeSlides(original))
  const cardStyle = (page) => page.locator('.owl-item.active article').first().evaluate((element) => {
    const { backgroundColor, borderRadius, padding } = getComputedStyle(element)
    return { backgroundColor, borderRadius, padding }
  })
  assert.deepEqual(await cardStyle(preview), await cardStyle(original))
  for (const page of [original, preview]) await page.getByRole('button', { name: 'Next testimonial', exact: true }).click()
  assert.deepEqual(await activeSlides(original), ['Testimonial 2', 'Testimonial 3', 'Testimonial 4'])
  assert.deepEqual(await activeSlides(preview), await activeSlides(original))

  await guest.getByRole('button', { name: 'Comment', exact: true }).click()
  const comment = guest.getByRole('dialog', { name: 'New comment', exact: true })
  try {
    const target = preview.getByText('Testimonial 2', { exact: true })
    await target.click({ timeout: 5000 })
    await comment.waitFor({ state: 'visible', timeout: 5000 })
    assert.equal(await target.evaluate((element) => element.ownerDocument.readyState), 'interactive')
  } finally {
    releaseImage()
  }
  await guest.keyboard.press('Escape')
  await comment.waitFor({ state: 'hidden' })
  await browseMode.click()

  for (const page of [original, preview]) await page.getByRole('link', { name: 'Open original booking form', exact: true }).click()
  const drawer = preview.getByRole('dialog', { name: 'Original booking drawer', exact: true })
  const originalDrawer = original.getByRole('dialog', { name: 'Original booking drawer', exact: true })
  await drawer.waitFor({ state: 'visible' })
  const drawerStyle = (element) => {
    const { backgroundColor, padding, width } = getComputedStyle(element)
    return { backgroundColor, padding, width }
  }
  assert.deepEqual(await drawer.evaluate(drawerStyle), await originalDrawer.evaluate(drawerStyle))
  const embed = drawer.locator('iframe[title="Sliding booking form"]')
  const address = embed.contentFrame().getByLabel('Pickup address', { exact: true })
  await address.waitFor({ state: 'visible' })
  assert.equal(await embed.getAttribute('src'), formUrl)
  assert.equal(await address.evaluate(() => window.origin), formOrigin)
  assert.ok(await embed.evaluate((element) => element.inert || getComputedStyle(element).pointerEvents === 'none'))
  assert.deepEqual(unapprovedRequests, [])
  for (const panel of [drawer, originalDrawer]) await panel.getByRole('button', { name: 'Close original drawer', exact: true }).click()
  await drawer.waitFor({ state: 'hidden' })

  for (const page of [guest, original]) await page.setViewportSize({ width: 390, height: 740 })
  for (const page of [original, preview]) {
    await page.locator('.owl-item').nth(2).waitFor({ state: 'hidden' })
    assert.deepEqual(await activeSlides(page), ['Testimonial 2'])
    await page.getByRole('link', { name: 'Open original booking form', exact: true }).click()
  }
  assert.deepEqual(await drawer.evaluate(drawerStyle), await originalDrawer.evaluate(drawerStyle))
  await address.waitFor({ state: 'visible' })
  assert.deepEqual(unapprovedRequests, [])
}, { serverImport: 'tests/preview-fixture.mjs', importOrigins: publisher }))

