import assert from 'node:assert/strict'
import { test } from 'node:test'
import { credentials, withBrowserServer } from './browser-server.mjs'

async function call(page, path, method = 'GET', data, token) {
  return page.evaluate(async ({ path, method, token, data }) => {
    const response = await fetch(path, {
      method,
      headers: { ...(token && { Authorization: 'Bearer ' + token }), ...(data !== undefined && { 'Content-Type': 'application/json' }) },
      body: data === undefined ? undefined : JSON.stringify(data),
    })
    const text = await response.text()
    return { status: response.status, text, body: text ? JSON.parse(text) : null }
  }, { path, method, token, data })
}

const frame = (page) => page.frameLocator('.preview-frame iframe')
const viewportControls = (page) => page.getByRole('group', { name: 'Preview viewport' })
const toolbar = (page) => page.getByRole('region', { name: 'Review controls', exact: true })
const phoneLayout = ({ width, height }) => width <= 640 || (width <= 960 && height <= 500)

function pointInPreview(locator, x, y) {
  return locator.evaluate((element, { x, y }) => {
    const bounds = element.getBoundingClientRect()
    return { x: (bounds.left + bounds.width * x) / window.innerWidth, y: (bounds.top + bounds.height * y) / window.innerHeight }
  }, { x, y })
}

async function assertPreviewViewport(page, mode) {
  const controls = viewportControls(page)
  const phone = phoneLayout(page.viewportSize())
  if (phone) {
    assert.equal(mode, 'Mobile')
    await controls.waitFor({ state: 'hidden' })
  } else {
    await controls.getByRole('button', { name: mode, exact: true }).and(page.locator('[aria-pressed="true"]')).waitFor()
  }
  const emulated = !phone && mode === 'Mobile'
  if (!emulated) {
    await page.waitForFunction(() => {
      const canvas = document.querySelector('.preview-canvas')?.getBoundingClientRect()
      const preview = document.querySelector('.preview-frame')?.getBoundingClientRect()
      return canvas && preview && preview.height > 0 && Math.abs(preview.width - canvas.width) < 1 && Math.abs(preview.height - canvas.height) < 1
    })
  }
  const viewport = await frame(page).locator('body').evaluate(({ ownerDocument: { defaultView } }) => ({
    width: defaultView.innerWidth, height: defaultView.innerHeight,
  }))
  const bounds = await page.locator('.preview-frame').boundingBox()
  assert.ok(bounds && bounds.height > 0)
  if (emulated) {
    const expected = { width: 390, height: 844 }
    assert.deepEqual(viewport, expected)
    assert.ok(Math.abs(bounds.width / bounds.height - expected.width / expected.height) < 0.002)
  } else {
    assert.deepEqual(viewport, { width: Math.round(bounds.width), height: Math.round(bounds.height) })
  }
  return viewport
}

async function assertToolbarLayout(page) {
  const controls = toolbar(page)
  await controls.waitFor()
  const { width, height } = page.viewportSize()
  const bounds = await controls.boundingBox()
  const workspace = await page.locator('.review-workspace').boundingBox()
  assert.ok(bounds && workspace && workspace.height > 0)
  assert.ok(workspace.y <= 1, 'The preview starts at the top on an ordinary review.')
  assert.ok(Math.abs(bounds.y + bounds.height - height) <= 1, 'The review toolbar sits along the bottom of the viewport.')
  assert.ok(workspace.y + workspace.height <= bounds.y + 1, 'Preview space ends before the toolbar begins.')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'The review has no horizontal overflow.')
  const mode = await controls.getByRole('group', { name: 'Review mode' }).boundingBox()
  assert.ok(mode && Math.abs(mode.x + mode.width / 2 - (bounds.x + bounds.width / 2)) <= 1,
    'Browse and Comment are centered in the review toolbar.')
  assert.equal(await controls.getByRole('button', { name: 'Preview options', exact: true }).count(), 0)
  if (phoneLayout({ width, height })) {
    const hitTargets = []
    for (const name of ['Browse', 'Comment', 'Feedback']) {
      const button = await controls.getByRole('button', { name, exact: true }).boundingBox()
      assert.ok(button && button.width >= 43 && button.height >= 43, `${name} has a touch-friendly hit target.`)
      assert.ok(button.x >= bounds.x && button.x + button.width <= bounds.x + bounds.width + 1, `${name} stays in the toolbar.`)
      assert.ok(hitTargets.every((other) => button.x >= other.x + other.width - 1 || button.x + button.width <= other.x + 1
        || button.y >= other.y + other.height - 1 || button.y + button.height <= other.y + 1), `${name} has an unobstructed hit target.`)
      hitTargets.push(button)
    }
    assert.equal(await viewportControls(page).isVisible(), false)
    assert.equal(await controls.locator('.review-title').isVisible(), false)
  } else {
    const identity = controls.locator('.review-identity')
    const title = await identity.getByRole('heading', { level: 1 }).boundingBox()
    const presets = await identity.getByRole('group', { name: 'Preview viewport' }).boundingBox()
    assert.ok(title && presets && title.x + title.width <= presets.x,
      'The viewport controls sit next to the project name.')
  }
}

async function setKeyboardViewport(page, height, offsetTop) {
  await page.evaluate(({ height, offsetTop }) => {
    const viewport = window.visualViewport
    Object.defineProperties(viewport, {
      height: { configurable: true, value: height },
      offsetTop: { configurable: true, value: offsetTop },
    })
    viewport.dispatchEvent(new Event('resize'))
    viewport.dispatchEvent(new Event('scroll'))
  }, { height, offsetTop })
}

async function restoreKeyboardViewport(page) {
  await page.evaluate(() => {
    const viewport = window.visualViewport
    Reflect.deleteProperty(viewport, 'height')
    Reflect.deleteProperty(viewport, 'offsetTop')
    viewport.dispatchEvent(new Event('resize'))
  })
}

test('the bottom toolbar supports touch review, draft recovery, retry, and historical links', { timeout: 90_000 }, async () => {
  await withBrowserServer(async ({ browser, origin }) => {
    const ownerContext = await browser.newContext({ viewport: { width: 1300, height: 900 } })
    const clientContext = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true })
    const owner = await ownerContext.newPage()
    await owner.goto(origin)
    await owner.getByRole('textbox', { name: 'Email' }).fill(credentials.email)
    await owner.getByLabel('Password', { exact: true }).fill(credentials.password)
    await owner.getByRole('button', { name: 'Sign in', exact: true }).click()
    await owner.getByRole('button', { name: 'New project', exact: true }).waitFor()
    const created = await call(owner, '/api/projects', 'POST', { name: 'Mobile pin review', previewId: 'fixture-page' })
    assert.equal(created.status, 201, created.text)
    const { id, activeVersionId } = created.body.project
    const path = '/api/reviews/' + id
    const ownerUrl = origin + '/review/' + id
    const share = await call(owner, '/api/projects/' + id + '/share', 'POST', {})
    assert.equal(share.status, 201, share.text)
    const { token } = share.body
    const guestUrl = ownerUrl + '#' + token

    await owner.goto(ownerUrl)
    await assertPreviewViewport(owner, 'Desktop')
    await owner.setViewportSize({ width: 1360, height: 820 })
    await assertPreviewViewport(owner, 'Desktop')
    await assertToolbarLayout(owner)
    await viewportControls(owner).getByRole('button', { name: 'Mobile', exact: true }).press('Enter')
    await assertPreviewViewport(owner, 'Mobile')
    await assertToolbarLayout(owner)
    const ownerFeedbackButton = toolbar(owner).getByRole('button', { name: 'Feedback', exact: true })
    await ownerFeedbackButton.press('Enter')
    const details = owner.getByRole('region', { name: 'Review details', exact: true })
    await details.getByText('Review', { exact: true }).waitFor()
    assert.equal(await owner.getByRole('button', { name: 'Clean preview', exact: true }).count(), 0)
    assert.equal(await owner.getByText(/CSS px/).count(), 0)
    await owner.getByRole('button', { name: 'Close feedback', exact: true }).press('Escape')
    await details.waitFor({ state: 'hidden' })
    assert.equal(await ownerFeedbackButton.evaluate((button) => button === document.activeElement), true)
    await viewportControls(owner).getByRole('button', { name: 'Desktop', exact: true }).press('Space')
    await assertPreviewViewport(owner, 'Desktop')
    await owner.getByRole('button', { name: 'General comment' }).click()
    const draftText = 'This draft survives closing the review tab.'
    await owner.getByRole('dialog', { name: 'New comment' }).getByRole('textbox', { name: 'Comment', exact: true }).fill(draftText)
    const encryptedDraft = await owner.waitForFunction(() => new Promise((resolve) => {
      const opening = indexedDB.open('rmc-review-drafts')
      opening.onerror = () => resolve(false)
      opening.onsuccess = () => {
        const db = opening.result
        const items = db.transaction('feedback').objectStore('feedback').getAll()
        items.onsuccess = () => {
          const item = items.result[0]
          db.close()
          resolve(Boolean(item?.metadata.bytes instanceof ArrayBuffer && item.metadata.iv.length === 12 && !Object.hasOwn(item, 'body')))
        }
      }
    }))
    assert.equal(await encryptedDraft.jsonValue(), true)
    await owner.close()
    const returningOwner = await ownerContext.newPage()
    await returningOwner.goto(ownerUrl)
    await returningOwner.getByRole('button', { name: 'Resume draft' }).click()
    const resumed = returningOwner.getByRole('dialog', { name: 'New comment' })
    assert.equal(await resumed.getByRole('textbox', { name: 'Comment', exact: true }).inputValue(), draftText)
    await resumed.getByRole('textbox', { name: 'Comment', exact: true }).press('Escape')
    await resumed.waitFor({ state: 'hidden' })
    await returningOwner.waitForFunction(() => new Promise((resolve) => {
      const opening = indexedDB.open('rmc-review-drafts')
      opening.onsuccess = () => {
        const db = opening.result
        const count = db.transaction('feedback').objectStore('feedback').count()
        count.onsuccess = () => { db.close(); resolve(count.result === 0) }
      }
    }))
    await returningOwner.reload()
    await returningOwner.getByRole('button', { name: 'General comment' }).waitFor()

    const client = await clientContext.newPage()
    await client.goto(guestUrl)
    assert.equal(await client.getByRole('button', { name: 'Resume draft' }).count(), 0)
    await assertPreviewViewport(client, 'Mobile')
    for (const layout of [
      { width: 320, height: 700 }, { width: 430, height: 932 }, { width: 640, height: 930 },
      { width: 844, height: 393 }, { width: 768, height: 1024 },
    ]) {
      await client.setViewportSize(layout)
      await assertToolbarLayout(client)
      await assertPreviewViewport(client, phoneLayout(layout) ? 'Mobile' : 'Desktop')
    }
    await viewportControls(client).getByRole('button', { name: 'Desktop', exact: true }).tap()
    await client.setViewportSize({ width: 393, height: 852 })
    const nativeViewport = await assertPreviewViewport(client, 'Mobile')
    assert.equal(nativeViewport.width, 393)
    await assertToolbarLayout(client)
    const comment = client.getByRole('dialog', { name: 'New comment' })
    const feedback = client.locator('#feedback-panel')
    await toolbar(client).getByRole('button', { name: 'Feedback', exact: true }).tap()
    await feedback.getByRole('button', { name: 'General comment', exact: true }).tap()
    await comment.getByText('General comment', { exact: true }).waitFor()
    await feedback.waitFor({ state: 'hidden' })
    await comment.getByRole('button', { name: 'Cancel', exact: true }).tap()
    await comment.waitFor({ state: 'hidden' })
    const mode = toolbar(client).getByRole('group', { name: 'Review mode' })
    await mode.getByRole('button', { name: 'Browse', exact: true }).tap()
    assert.equal(await mode.getByRole('button', { name: 'Browse', exact: true }).getAttribute('aria-pressed'), 'true')
    await mode.getByRole('button', { name: 'Comment', exact: true }).tap()
    assert.equal(await mode.getByRole('button', { name: 'Comment', exact: true }).getAttribute('aria-pressed'), 'true')
    await client.locator('.preview-frame[data-comment-disabled="false"][aria-busy="false"]').waitFor()
    const preview = await frame(client).owner().boundingBox()
    assert.ok(preview)
    const headingPoint = await pointInPreview(frame(client).getByRole('heading', { level: 1 }), 0.3, 0.7)
    const tap = { x: Math.round(preview.x + preview.width * headingPoint.x), y: Math.round(preview.y + preview.height * headingPoint.y) }
    await client.touchscreen.tap(tap.x, tap.y)
    const marker = frame(client).locator('[data-margin-overlay] .draft-marker')
    await marker.waitFor({ state: 'visible' })
    const markerPoint = await pointInPreview(marker, 0.5, 0.5)
    assert.ok(Math.hypot(preview.x + preview.width * markerPoint.x - tap.x, preview.y + preview.height * markerPoint.y - tap.y) <= 2,
      'The draft marker follows the tap in the mobile preview.')
    assert.equal(await comment.getByLabel('Display name').count(), 0)
    const composer = await comment.boundingBox()
    const save = comment.getByRole('button', { name: 'Save', exact: true })
    const input = comment.getByRole('textbox', { name: 'Comment', exact: true })
    const saveBounds = await save.boundingBox()
    assert.ok(composer && composer.x >= 0 && composer.x + composer.width <= nativeViewport.width && composer.width >= nativeViewport.width - 24,
      'The mobile composer fits the screen and uses the available width.')
    assert.ok(saveBounds && saveBounds.height >= 43, 'The mobile Save button has a touch-friendly hit target.')
    assert.notEqual(await comment.evaluate((dialog) => getComputedStyle(dialog, '::backdrop').backgroundColor),
      'rgba(0, 0, 0, 0)', 'The phone composer dims the preview behind it.')
    assert.equal(await input.evaluate((element) => document.activeElement === element), true,
      'Opening a comment focuses its input for immediate typing.')
    await input.fill('Check this heading on mobile.')
    await setKeyboardViewport(client, 340, 42)
    const centered = await comment.evaluate((dialog) => new Promise((resolve) => requestAnimationFrame(() => {
      const viewport = window.visualViewport
      const { top, bottom, left, right } = dialog.getBoundingClientRect()
      resolve(Math.abs((top + bottom) / 2 - (viewport.offsetTop + viewport.height / 2)) <= 4
        && left >= viewport.offsetLeft && right <= viewport.offsetLeft + viewport.width)
    })))
    assert.ok(centered, 'The composer centers in the visible area above the keyboard.')
    for (const control of [input, save]) {
      const bounds = await control.boundingBox()
      assert.ok(bounds && bounds.y >= 42 && bounds.y + bounds.height <= 382,
        'The keyboard leaves the input and Save button visible.')
    }
    assert.equal(await input.evaluate((element) => document.activeElement === element), true)
    assert.equal(await input.inputValue(), 'Check this heading on mobile.')
    assert.equal(await comment.getByRole('checkbox', { name: 'Request a change' }).isChecked(), true)
    const requests = []
    await client.route('**' + path + '/comments', async (route) => {
      requests.push(route.request().postDataJSON().idempotencyKey)
      const response = await route.fetch()
      assert.equal(response.status(), 201, await response.text())
      if (requests.length === 1) await route.abort('internetdisconnected')
      else await route.fulfill({ response })
    })
    await save.tap()
    await comment.getByRole('alert').getByText(/Could not reach the server/).waitFor()
    await marker.waitFor({ state: 'visible' })
    assert.equal(await comment.getByRole('textbox', { name: 'Comment', exact: true }).inputValue(), 'Check this heading on mobile.')
    await save.tap()
    await comment.waitFor({ state: 'hidden' })
    await restoreKeyboardViewport(client)
    await marker.waitFor({ state: 'hidden' })
    assert.equal(requests.length, 2)
    assert.ok(requests[0])
    assert.equal(requests[1], requests[0])
    await client.unroute('**' + path + '/comments')

    const fetched = await call(client, path, 'GET', undefined, token)
    assert.equal(fetched.status, 200, fetched.text)
    assert.equal(fetched.body.threads.length, 1)
    const [thread] = fetched.body.threads
    assert.equal(thread.anchor.elementId, 'hero-heading')
    assert.deepEqual({ width: thread.context.width, height: thread.context.height }, nativeViewport)
    assert.equal(thread.requestsChange, true)
    assert.equal(fetched.body.project.workflow.status, 'changes_requested')
    assert.equal(await toolbar(client).locator('.review-current-status').isVisible(), false)
    await client.getByRole('button', { name: 'Close feedback' }).click()
    const pin = frame(client).getByRole('button', { name: 'Open comment 1' })
    await pin.waitFor()
    await client.setViewportSize({ width: 768, height: 1024 })
    await assertPreviewViewport(client, 'Desktop')
    await pin.waitFor({ state: 'hidden' })
    await client.setViewportSize({ width: 393, height: 852 })
    await assertPreviewViewport(client, 'Mobile')
    await client.getByRole('button', { name: 'Feedback' }).click()
    const browserAndOs = [thread.context.browser, thread.context.os].filter(Boolean).join(' · ')
    assert.ok(browserAndOs, 'The saved comment includes browser or operating system details.')
    assert.equal(await feedback.getByText(browserAndOs, { exact: true }).count(), 0)
    assert.equal(await feedback.getByText(/CSS px|Scroll position|Screen capture unavailable/i).count(), 0)
    await feedback.getByRole('button', { name: 'View', exact: true }).click()
    await feedback.waitFor({ state: 'hidden' })
    await assertPreviewViewport(client, 'Mobile')
    await pin.waitFor()
    const beforeMove = await pin.evaluate((element) => element.style.left)
    await frame(client).getByRole('heading', { level: 1 }).evaluate((heading) => { heading.style.transform = 'translateX(24px)' })
    await pin.evaluate((element) => new Promise((resolve) => {
      const observer = new MutationObserver(() => { observer.disconnect(); resolve() })
      observer.observe(element, { attributes: true, attributeFilter: ['style'] })
      requestAnimationFrame(() => requestAnimationFrame(() => { observer.disconnect(); resolve() }))
    }))
    assert.notEqual(await pin.evaluate((element) => element.style.left), beforeMove)
    await frame(client).getByRole('heading', { level: 1 }).evaluate((heading) => heading.remove())
    await pin.waitFor({ state: 'hidden' })
    await client.getByRole('button', { name: 'Feedback' }).click()
    await client.getByText('Referenced element missing or hidden').waitFor()
    await client.getByText('Check this heading on mobile.').waitFor()
    await client.getByRole('button', { name: 'Close feedback' }).click()
    await client.reload()
    await pin.waitFor()

    const resolved = await call(returningOwner, path + '/comments/' + thread.id, 'PATCH', { status: 'resolved', versionId: activeVersionId })
    assert.equal(resolved.status, 200, resolved.text)
    const draft = await call(returningOwner, path + '/versions', 'POST', { name: 'Second review', copyVersionId: activeVersionId })
    assert.equal(draft.status, 201, draft.text)
    const next = await call(returningOwner, path + '/versions/' + draft.body.id + '/activate', 'POST', { expectedActive: activeVersionId })
    assert.equal(next.status, 204, next.text)
    const historical = new URL(guestUrl)
    historical.searchParams.set('version', activeVersionId)
    await client.goto(historical.href)
    await client.getByText(/This review is read-only/).waitFor()
    assert.equal(await client.getByRole('button', { name: 'Comment', exact: true }).isDisabled(), true)
    await client.getByRole('button', { name: 'Feedback' }).click()
    await client.getByText('Check this heading on mobile.').waitFor()
    assert.equal(await feedback.getByRole('button', { name: 'General comment', exact: true }).count(), 0)
    assert.equal(await client.getByRole('link', { name: 'View latest version' }).getAttribute('href'), '/review/' + id + '#' + token)
    await feedback.getByRole('button', { name: 'View thread for comment 1', exact: true }).click()
    await client.getByRole('link', { name: 'Submit a correction in the current review' }).click()
    const correction = client.getByRole('dialog', { name: 'Submit a correction' })
    await correction.waitFor()
    assert.equal(await correction.getByLabel('Display name').count(), 0)
    await correction.getByRole('textbox', { name: 'Correction', exact: true }).fill('The heading now works; please use this wording.')
    await correction.getByRole('button', { name: 'Submit a correction' }).click()
    await client.getByText('Correction submitted.').waitFor()
    const reviewed = await call(client, path, 'GET', undefined, token)
    assert.equal(reviewed.body.threads.length, 1)
    assert.equal(reviewed.body.threads[0].correctionFor, thread.id)
    assert.equal(new URL(client.url()).hash, '#' + token)
    assert.equal(await toolbar(client).getByRole('button', { name: 'Preview options', exact: true }).count(), 0)
    await client.setViewportSize({ width: 768, height: 1024 })
    const clientDetails = client.getByRole('region', { name: 'Review details', exact: true })
    if (!await feedback.isVisible()) await toolbar(client).getByRole('button', { name: 'Feedback', exact: true }).tap()
    await clientDetails.waitFor()
    assert.equal(await toolbar(client).getByRole('button', { name: 'Preview options', exact: true }).count(), 0)
    for (const name of ['Version history', 'Versions and rounds', 'Submit changes', 'Reload preview']) {
      assert.equal(await client.getByRole('button', { name, exact: true }).count(), 0)
    }
    assert.equal(await client.getByRole('link', { name: 'Open original page', exact: true }).count(), 0)
    assert.equal(await client.getByLabel('Preview source', { exact: true }).count(), 0)
  })
})

test('View scrolls a resolved client pin on a tall element into the reviewer’s preview', { timeout: 60_000 }, async () => {
  await withBrowserServer(async ({ browser, origin }) => {
    const owner = await browser.newPage({ viewport: { width: 1300, height: 900 } })
    await owner.goto(origin)
    await owner.getByRole('textbox', { name: 'Email' }).fill(credentials.email)
    await owner.getByLabel('Password', { exact: true }).fill(credentials.password)
    await owner.getByRole('button', { name: 'Sign in', exact: true }).click()
    await owner.getByRole('button', { name: 'New project', exact: true }).waitFor()
    const created = await call(owner, '/api/projects', 'POST', { name: 'View pinned feedback', previewId: 'fixture-page' })
    assert.equal(created.status, 201, created.text)
    const { id, activeVersionId } = created.body.project
    const ownerUrl = origin + '/review/' + id
    const path = '/api/reviews/' + id
    const share = await call(owner, '/api/projects/' + id + '/share', 'POST', {})
    assert.equal(share.status, 201, share.text)
    const { token } = share.body

    const client = await browser.newPage({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true })
    await client.goto(ownerUrl + '#' + token)
    await assertPreviewViewport(client, 'Mobile')
    await toolbar(client).getByRole('button', { name: 'Comment', exact: true }).tap()
    await client.locator('.preview-frame[data-comment-disabled="false"][aria-busy="false"]').waitFor()
    const anchor = (page) => frame(page).locator('[data-review-id="collection-copy"]')
    const makeTall = (element) => { element.style.minHeight = '2200px' }
    await anchor(client).evaluate(makeTall)
    await anchor(client).evaluate((element) => element.scrollIntoView({ block: 'end', behavior: 'instant' }))
    const anchorPoint = await pointInPreview(anchor(client), 0.5, 0.9)
    const previewBox = await frame(client).owner().boundingBox()
    assert.ok(previewBox)
    await client.touchscreen.tap(previewBox.x + anchorPoint.x * previewBox.width, previewBox.y + anchorPoint.y * previewBox.height)
    const comment = client.getByRole('dialog', { name: 'New comment' })
    const body = 'Check this exact spot near the bottom of the collection.'
    await comment.getByRole('textbox', { name: 'Comment', exact: true }).fill(body)
    await comment.getByRole('button', { name: 'Save', exact: true }).tap()
    await comment.waitFor({ state: 'hidden' })

    const saved = await call(owner, path)
    assert.equal(saved.status, 200, saved.text)
    const [thread] = saved.body.threads
    assert.equal(thread.anchor.elementId, 'collection-copy')
    assert.ok(thread.context.scrollY > 1000 && thread.anchor.y > 85)
    const resolved = await call(owner, path + '/comments/' + thread.id, 'PATCH', { status: 'resolved', versionId: activeVersionId })
    assert.equal(resolved.status, 200, resolved.text)

    await owner.goto(ownerUrl)
    await assertPreviewViewport(owner, 'Desktop')
    await anchor(owner).evaluate(makeTall)
    const feedback = owner.getByRole('button', { name: 'Feedback', exact: true })
    await feedback.click()
    const panel = owner.locator('#feedback-panel')
    await panel.getByText(body, { exact: true }).waitFor()
    await panel.getByText('Pin is from another viewport', { exact: true }).waitFor()
    const expandThread = panel.getByRole('button', { name: 'View thread for comment 1', exact: true, expanded: false })
    const collapseThread = panel.getByRole('button', { name: 'Hide thread for comment 1', exact: true, expanded: true })
    await expandThread.click()
    await collapseThread.waitFor()
    assert.equal(await panel.getByText('Use original viewport', { exact: true }).count(), 0)
    await collapseThread.press('Space')
    await expandThread.waitFor()
    await viewportControls(owner).getByRole('button', { name: 'Desktop', pressed: true }).waitFor()
    const view = panel.getByRole('button', { name: 'View', exact: true })
    assert.equal(await view.locator('svg[aria-hidden="true"]').count(), 1)
    await view.press('Enter')
    await panel.waitFor({ state: 'hidden' })
    assert.equal(await feedback.evaluate((button) => button === document.activeElement), true)
    await viewportControls(owner).getByRole('button', { name: 'Mobile', pressed: true }).waitFor()

    const pin = frame(owner).getByRole('button', { name: 'Open comment 1', pressed: true })
    await pin.waitFor()
    const preview = await (await frame(owner).owner().elementHandle()).contentFrame()
    await preview.waitForFunction(({ id, x, y }) => {
      const marker = document.querySelector('[data-margin-overlay]').shadowRoot.querySelector('button[data-comment-id="' + id + '"]')
      const target = document.querySelector('[data-review-id="collection-copy"]').getBoundingClientRect()
      const { top, bottom, left, right } = marker.getBoundingClientRect()
      return top >= 0 && bottom <= innerHeight && scrollY > 1000
        && Math.hypot((left + right) / 2 - target.left - target.width * x / 100,
          (top + bottom) / 2 - target.top - target.height * y / 100) <= 2
    }, { id: thread.id, x: thread.anchor.x, y: thread.anchor.y }, { timeout: 5000 })
  })
})

test('View scrolls to a desktop comment without resizing the current preview', { timeout: 60_000 }, async () => {
  await withBrowserServer(async ({ browser, origin }) => {
    const page = await browser.newPage({ viewport: { width: 1500, height: 980 } })
    await page.goto(origin)
    await page.getByRole('textbox', { name: 'Email' }).fill(credentials.email)
    await page.getByLabel('Password', { exact: true }).fill(credentials.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByRole('button', { name: 'New project', exact: true }).waitFor()
    const created = await call(page, '/api/projects', 'POST', { name: 'Desktop pin review', previewId: 'fixture-page' })
    assert.equal(created.status, 201, created.text)
    const { id } = created.body.project
    await page.goto(origin + '/review/' + id)

    const original = await assertPreviewViewport(page, 'Desktop')
    await toolbar(page).getByRole('button', { name: 'Comment', exact: true }).click()
    await page.locator('.preview-frame[data-comment-disabled="false"][aria-busy="false"]').waitFor()
    const anchor = frame(page).locator('[data-review-id="collection-copy"]')
    await anchor.evaluate((element) => {
      element.style.minHeight = '2200px'
      element.scrollIntoView({ block: 'end', behavior: 'instant' })
    })
    const point = await pointInPreview(anchor, 0.24, 0.9)
    const previewBox = await frame(page).owner().boundingBox()
    assert.ok(previewBox)
    await page.mouse.click(previewBox.x + point.x * previewBox.width, previewBox.y + point.y * previewBox.height)
    const comment = page.getByRole('dialog', { name: 'New comment' })
    const body = 'Check this point near the bottom of the collection on desktop.'
    await comment.getByRole('textbox', { name: 'Comment', exact: true }).fill(body)
    await comment.getByRole('button', { name: 'Save', exact: true }).click()
    await comment.waitFor({ state: 'hidden' })
    const report = await call(page, '/api/reviews/' + id)
    const [thread] = report.body.threads
    assert.equal(thread.anchor.elementId, 'collection-copy')
    assert.deepEqual({ width: thread.context.width, height: thread.context.height }, original)
    assert.ok(thread.anchor.y > 85)

    await page.setViewportSize({ width: 1100, height: 720 })
    await anchor.evaluate(({ ownerDocument: { defaultView } }) => defaultView.scrollTo({ top: 0, behavior: 'instant' }))
    const feedback = toolbar(page).getByRole('button', { name: 'Feedback', exact: true })
    const panel = page.locator('#feedback-panel')
    if (!await panel.isVisible()) await feedback.click()
    await panel.getByText(body, { exact: true }).waitFor()
    const current = await assertPreviewViewport(page, 'Desktop')
    assert.notEqual(current.width, original.width)
    assert.notEqual(current.height, original.height)
    const bounds = await page.locator('.preview-frame').boundingBox()
    await panel.getByRole('button', { name: 'View', exact: true }).press('Enter')
    await panel.waitFor({ state: 'hidden' })
    assert.equal(await feedback.evaluate((button) => button === document.activeElement), true)
    assert.deepEqual(await assertPreviewViewport(page, 'Desktop'), current)
    assert.deepEqual(await page.locator('.preview-frame').boundingBox(), bounds)

    const preview = await (await frame(page).owner().elementHandle()).contentFrame()
    await preview.waitForFunction(({ id, x, y }) => {
      const marker = document.querySelector('[data-margin-overlay]')?.shadowRoot.querySelector('button[data-comment-id="' + id + '"][aria-pressed="true"]')
      if (!marker) return false
      const target = document.querySelector('[data-review-id="collection-copy"]').getBoundingClientRect()
      const { top, bottom, left, right } = marker.getBoundingClientRect()
      return top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth && scrollY > 1000
        && Math.hypot((left + right) / 2 - target.left - target.width * x / 100,
          (top + bottom) / 2 - target.top - target.height * y / 100) <= 2
    }, { id: thread.id, x: thread.anchor.x, y: thread.anchor.y }, { timeout: 5000 })
  })
})
