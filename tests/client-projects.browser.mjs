import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { credentials, withBrowserServer } from './browser-server.mjs'

const publisher = 'https://preview-fixture.example.com'

test('a client link groups multiple projects and only grants access to the selected projects', { timeout: 75_000 }, async () => {
  await withBrowserServer(async ({ browser, databaseFile, origin }) => {
    const owner = await browser.newPage()
    const guest = await browser.newPage({ viewport: { width: 1024, height: 800 } })
    await owner.goto(origin)
    await owner.getByLabel('Email', { exact: true }).fill(credentials.email)
    await owner.getByLabel('Password', { exact: true }).fill(credentials.password)
    await owner.getByRole('button', { name: 'Sign in', exact: true }).click()
    await owner.getByRole('heading', { name: 'Projects', exact: true }).waitFor()
    const create = (name, portfolioId, previewUrl) => owner.evaluate(async (body) => {
      const response = await fetch('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body) })
      return { status: response.status, data: await response.json() }
    }, { name, portfolioId, ...(previewUrl ? { previewUrl } : { previewId: 'fixture-page' }) }).then(({ status, data }) => {
      assert.equal(status, 201, JSON.stringify(data))
      return data.project
    })

    const amb = await create('Amb')
    const quote = await create('Quote landing page', amb.portfolioId, publisher + '/quote')
    function clearQuoteThumbnail() {
      const database = new DatabaseSync(databaseFile, { timeout: 5_000 })
      try {
        const result = database.prepare('UPDATE previews SET thumbnail = NULL WHERE id = ? AND thumbnail IS NOT NULL').run(quote.preview.id)
        assert.equal(result.changes, 1)
      } finally {
        database.close()
      }
    }
    async function assertThumbnail(image) {
      await image.scrollIntoViewIfNeeded({ timeout: 15_000 })
      assert.ok(await image.evaluate(async (element) => {
        await element.decode()
        return element.naturalWidth
      }))
    }
    const services = await create('Services landing page', amb.portfolioId)
    await create('Summer campaign')
    const outsider = await create('Private campaign')
    async function update(path, method, body, status) {
      const result = await owner.evaluate(async ({ path, method, body }) => {
        const response = await fetch('/api' + path, { method, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body) })
        return { status: response.status, data: await response.json() }
      }, { path, method, body })
      assert.equal(result.status, status, JSON.stringify(result.data))
      return result.data
    }
    await update('/portfolios/' + amb.portfolioId, 'PATCH', { name: amb.name, clientName: 'Amb Painting Services' }, 200)
    const commentsPath = '/reviews/' + services.id + '/comments'
    const versionId = services.activeVersionId
    const resolved = await update(commentsPath, 'POST', {
      body: 'The old headline needs more context.', anchor: null, versionId, idempotencyKey: randomUUID(),
    }, 201)
    await update(commentsPath + '/' + resolved.id, 'PATCH', { status: 'resolved', versionId }, 200)
    await update(commentsPath, 'POST', {
      body: 'Please check the contact details.', anchor: null, versionId, idempotencyKey: randomUUID(),
    }, 201)

    assert.equal((await owner.request.get(origin + '/api/projects/' + quote.id + '/thumbnail')).status(), 200)
    clearQuoteThumbnail()
    await owner.reload()
    const ownerQuote = owner.getByRole('button', { name: 'Open ' + quote.name + ' review', exact: true })
    await assertThumbnail(ownerQuote.locator('.project-thumbnail img'))
    await owner.getByRole('button', { name: 'Share multiple projects', exact: true }).click()
    const share = owner.getByRole('dialog', { name: 'Share multiple projects', exact: true })
    await share.getByRole('checkbox', { name: /Amb Painting Services/ }).check()
    await share.getByLabel('Summer campaign', { exact: true }).check()
    const password = 'Client project suite password'
    await share.getByLabel('Review password (optional)').fill(password)
    await share.getByRole('button', { name: 'Generate link', exact: true }).click()
    const url = new URL(await share.getByLabel('Client projects link', { exact: true }).inputValue())
    assert.equal(url.pathname, '/client-projects')
    const token = url.hash.slice(1)
    const headers = { Authorization: 'Bearer ' + token }
    assert.equal((await guest.request.get(origin + '/api/client-projects/review', { headers })).status(), 423)
    assert.equal((await guest.request.get(origin + '/api/reviews/' + outsider.id, { headers })).status(), 404)

    async function unlock(page) {
      await page.goto(url.href)
      await page.getByLabel('Review password', { exact: true }).fill(password)
      await page.getByRole('button', { name: 'Unlock review', exact: true }).click()
      await page.getByRole('heading', { name: 'Your projects', exact: true }).waitFor()
    }
    clearQuoteThumbnail()
    await unlock(guest)
    const group = guest.getByRole('region', { name: 'Amb', exact: true })
    const cards = group.getByRole('list', { name: 'Landing Pages for Amb', exact: true })
    assert.equal(await group.count(), 1)
    assert.equal(await cards.getByRole('listitem').count(), 3)
    assert.equal(await cards.getByRole('link', { name: /^Open review for/ }).count(), 3)
    assert.equal(await guest.getByRole('region', { name: 'Summer campaign', exact: true }).count(), 1)
    assert.equal(await guest.getByText('Private campaign', { exact: true }).count(), 0)
    const openQuote = cards.getByRole('link', { name: 'Open review for ' + quote.name, exact: true })
    await assertThumbnail(openQuote.locator('.portfolio-thumbnail img'))
    const openServices = cards.getByRole('link', { name: 'Open review for ' + services.name, exact: true })
    const servicesCard = cards.getByRole('listitem').filter({
      has: guest.getByRole('link', { name: 'Open review for ' + services.name, exact: true }),
    })
    assert.match(await servicesCard.innerText(), /Amb Painting Services/)
    const date = servicesCard.locator('time')
    assert.equal(await date.getAttribute('datetime'), services.createdAt)
    assert.equal(await date.innerText(), new Intl.DateTimeFormat('en-US', {
      month: 'short', day: 'numeric', timeZone: 'UTC',
    }).format(new Date(services.createdAt)))
    const count = servicesCard.getByTitle('2 total comments', { exact: true })
    await count.waitFor()
    assert.match(await count.innerText(), /^2\b/)

    const openAction = openQuote.getByText('Open review', { exact: true })
    await openAction.waitFor({ state: 'hidden' })
    const quotePreview = openQuote.locator('.portfolio-canvas-preview')
    await quotePreview.hover()
    await openAction.waitFor()
    await openQuote.getByText(new URL(publisher).host + '/quote', { exact: true }).waitFor()
    await guest.getByRole('heading', { name: 'Your projects', exact: true }).hover()
    await openAction.waitFor({ state: 'hidden' })
    await openQuote.focus()
    await guest.keyboard.press('Shift+Tab')
    await guest.keyboard.press('Tab')
    assert.equal(await openQuote.evaluate((link) => link.matches(':focus-visible')), true)
    await openAction.waitFor()
    for (const [page, activate] of [
      [quote, () => openQuote.press('Enter')],
      [quote, async () => { await quotePreview.hover(); await openAction.click() }],
      [quote, () => openQuote.getByRole('heading', { name: /Quote landing page/ }).click()],
      [services, async () => {
        await openServices.locator('.portfolio-thumbnail img').waitFor()
        await openServices.locator('.portfolio-canvas-preview').click()
      }],
    ]) {
      const action = cards.getByRole('link', { name: 'Open review for ' + page.name, exact: true })
      const destination = new URL(await action.getAttribute('href'), origin)
      assert.equal(destination.pathname, '/review/' + page.id)
      await activate()
      await guest.getByRole('heading', { name: page.name, level: 1, exact: true }).waitFor()
      assert.equal(guest.url(), destination.href)
      await guest.getByRole('button', { name: 'Project overview', exact: true }).click()
      await guest.getByRole('heading', { name: 'Your projects', exact: true }).waitFor()
    }

    const touch = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    await unlock(touch)
    const touchLink = touch.getByRole('link', { name: 'Open review for ' + quote.name, exact: true })
    const touchAction = touchLink.getByText('Open review', { exact: true })
    await touchAction.waitFor()
    assert.equal(await touch.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    await touchAction.tap()
    await touch.getByRole('main', { name: quote.name, exact: true }).waitFor()

    await share.getByRole('button', { name: 'Revoke link', exact: true }).click()
    await share.getByText('Client link revoked.').waitFor()
    await guest.reload()
    await guest.getByRole('heading', { name: /unavailable/i }).waitFor()
    assert.equal((await guest.request.get(origin + '/api/reviews/' + quote.id, { headers })).status(), 404)
  }, { serverImport: 'tests/preview-fixture.mjs', importOrigins: publisher })
})
