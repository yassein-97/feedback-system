import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { credentials, withBrowserServer } from './browser-server.mjs'

const fixtureOrigin = 'https://preview-fixture.example.com'

test('landing page totals include existing and newly created pages without reloading', { timeout: 60_000 }, async () => {
  await withBrowserServer(async ({ browser, origin }) => {
    const owner = await browser.newPage()
    await owner.goto(origin)
    await owner.getByLabel('Email', { exact: true }).fill(credentials.email)
    await owner.getByLabel('Password', { exact: true }).fill(credentials.password)
    await owner.getByRole('button', { name: 'Sign in', exact: true }).click()

    const newProject = owner.getByRole('button', { name: 'New project', exact: true })
    const form = owner.getByRole('dialog', { name: 'New project' })
    const share = owner.getByRole('dialog', { name: 'Share review' })
    const closeShare = share.getByRole('button', { name: 'Close dialog' })
    const total = owner.getByRole('button', { name: /^All landing pages/ }).locator('.filter-count')
    const firstProject = owner.getByRole('region', { name: 'Launch campaign', exact: true })
    const secondProject = owner.getByRole('region', { name: 'Renewal campaign', exact: true })

    await newProject.click()
    await form.getByLabel('Project name').fill('Launch campaign')
    await form.getByLabel('Project Type').selectOption({ label: 'Multiple Landing Pages' })
    await form.getByLabel('Page URL 1', { exact: true }).fill(fixtureOrigin + '/launch-home')
    await form.getByLabel('Page URL 2', { exact: true }).fill(fixtureOrigin + '/launch-details')
    await form.getByRole('button', { name: 'Create project', exact: true }).click()
    await closeShare.click()
    assert.equal(await total.innerText(), '2')

    await newProject.click()
    await form.getByLabel('Project name').fill('Renewal campaign')
    await form.getByLabel('Landing page URL', { exact: true }).fill(fixtureOrigin + '/renewal')
    await form.getByRole('button', { name: 'Create project', exact: true }).click()
    await share.getByText('Clients can comment on and approve active pages in Renewal campaign using this review link.').waitFor()
    await closeShare.click()

    assert.equal(await total.innerText(), '3')
    assert.equal(await owner.locator('.project-count').innerText(), '3 pages')
    assert.equal(await firstProject.getByRole('button', { name: /^Open Page for/ }).count(), 2)
    assert.equal(await secondProject.getByRole('button', { name: /^Open Page for/ }).count(), 1)

    const project = owner.getByRole('combobox', { name: 'Project', exact: true })
    await project.selectOption({ label: 'Launch campaign' })
    await owner.getByRole('button', { name: 'Add landing page', exact: true }).click()
    const add = owner.getByRole('dialog', { name: 'Add landing page' })
    await add.getByLabel('Landing page name').fill('Launch confirmation')
    await add.getByLabel('Landing page URL', { exact: true }).fill(fixtureOrigin + '/launch-confirmation')
    await add.getByRole('button', { name: 'Add landing page', exact: true }).press('Enter')
    await add.waitFor({ state: 'hidden' })

    assert.equal(await total.innerText(), '3')
    assert.equal(await firstProject.getByText('3 landing pages', { exact: true }).count(), 1)
    assert.equal(await firstProject.getByRole('button', { name: 'Open Page for Launch confirmation', exact: true }).count(), 1)
    await project.selectOption({ label: 'All projects' })
    assert.equal(await total.innerText(), '4')
  }, { serverImport: 'tests/preview-fixture.mjs', importOrigins: fixtureOrigin })
})

async function samplePreview(page, points) {
  const screenshot = await page.screenshot({ scale: 'css' })
  return page.evaluate(async ({ png, points }) => {
    const bytes = Uint8Array.from(atob(png), (character) => character.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
    context.drawImage(bitmap, 0, 0)
    bitmap.close()
    return points.map(({ x, y }) => [...context.getImageData(Math.floor(x), Math.floor(y), 1, 1).data].slice(0, 3))
  }, { png: screenshot.toString('base64'), points })
}

async function assertMarkerAt(marker, point) {
  await marker.waitFor({ state: 'visible' })
  const bounds = await marker.boundingBox()
  assert.ok(bounds && Math.hypot(bounds.x + bounds.width / 2 - point.x, bounds.y + bounds.height / 2 - point.y) <= 2,
    'The draft marker is centered on the selection point.')
}

test('one project link opens all imported pages and keeps pinned change requests on their own pages', { timeout: 75_000 }, async () => {
  await withBrowserServer(async ({ browser, origin }) => {
    const owner = await browser.newPage()
    const client = await browser.newPage()
    const previewErrors = []
    client.on('console', (message) => { if (message.type() === 'error') previewErrors.push(message.text()) })
    client.on('pageerror', (error) => previewErrors.push(error.message))
    await client.route(fixtureOrigin + '/**', (route) => route.abort())
    await owner.goto(origin)
    await owner.getByLabel('Email', { exact: true }).fill(credentials.email)
    await owner.getByLabel('Password', { exact: true }).fill(credentials.password)
    await owner.getByRole('button', { name: 'Sign in', exact: true }).click()
    await owner.getByRole('button', { name: 'New project', exact: true }).click()
    const form = owner.getByRole('dialog', { name: 'New project' })
    await form.getByLabel('Project name').fill('Client launch pages')
    await form.getByLabel('Project Type').selectOption({ label: 'Multiple Landing Pages' })
    await form.getByLabel('Page URL 1', { exact: true }).fill(fixtureOrigin + '/first-page')
    await form.getByLabel('Page URL 2', { exact: true }).fill(fixtureOrigin + '/missing')
    await form.getByRole('button', { name: 'Create project', exact: true }).click()
    await form.getByRole('alert').getByText(/Page URL 2 could not be imported/).waitFor()
    assert.equal(await form.getByLabel('Page URL 1', { exact: true }).inputValue(), fixtureOrigin + '/first-page')
    const empty = await owner.evaluate(async () => (await (await fetch('/api/portfolios')).json()).portfolios)
    assert.deepEqual(empty, [])

    await form.getByLabel('Page URL 2', { exact: true }).fill(fixtureOrigin + '/second-page')
    await form.getByRole('button', { name: 'Add URL', exact: true }).click()
    await form.getByLabel('Page URL 3', { exact: true }).fill(fixtureOrigin + '/third-page')

    const createUrl = origin + '/api/portfolios'
    const submissions = []
    let createdPortfolioId
    const replaceFirstResponse = async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      submissions.push(route.request().postDataJSON())
      const response = await route.fetch()
      assert.equal(response.status(), 201, await response.text())
      if (submissions.length === 1) {
        createdPortfolioId = (await response.json()).portfolio.id
        await route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad Gateway</h1>' })
      } else {
        await route.fulfill({ response })
      }
    }
    await owner.route(createUrl, replaceFirstResponse)
    await form.getByRole('button', { name: 'Create project', exact: true }).click()
    const share = owner.getByRole('dialog', { name: 'Share review' })
    await share.waitFor()
    await owner.unroute(createUrl, replaceFirstResponse)
    assert.equal(submissions.length, 2)
    assert.ok(submissions[0].idempotencyKey)
    assert.deepEqual(submissions[1], submissions[0])
    const { portfolios } = await owner.evaluate(async () => (await fetch('/api/portfolios')).json())
    assert.deepEqual(portfolios.map(({ id, name }) => [id, name]), [[createdPortfolioId, 'Client launch pages']])

    await share.getByRole('button', { name: 'Generate link', exact: true }).click()
    const link = share.getByLabel('Client review link')
    await link.waitFor()
    const projectLink = new URL(await link.inputValue())
    assert.match(projectLink.pathname, /^\/project\//)
    const projectId = projectLink.pathname.split('/').at(-1)
    const token = projectLink.hash.slice(1)
    assert.ok(token)

    await client.goto(projectLink.href)
    await client.getByRole('heading', { name: 'Client launch pages', exact: true }).waitFor()
    assert.deepEqual(await client.getByRole('heading', { level: 2 }).allTextContents(),
      ['First Page', 'Second Page', 'Third Page'].map((page) => page + ' | Client launch pages'))
    const names = ['First Page', 'Second Page']
    const messages = ['Please change the first button.', 'Please update the second button.']
    const pageIds = []
    for (const [index, name] of names.entries()) {
      await client.getByRole('link', { name: 'Open review for ' + name, exact: true }).click()
      await client.getByRole('heading', { name, exact: true }).waitFor()
      pageIds.push(new URL(client.url()).pathname.split('/').at(-1))
      assert.equal(new URL(client.url()).hash, projectLink.hash)
      await client.locator('.preview-frame[data-comment-disabled="false"][aria-busy="false"]').waitFor({ timeout: 12_000 }).catch((error) => {
        throw new Error(`The preview did not connect. ${previewErrors.join('\n')}`, { cause: error })
      })
      const frame = client.frameLocator('iframe[title="' + name + ' preview"]')
      const overlay = frame.locator('[data-margin-overlay]')
      const outline = overlay.locator('.highlight[data-selected="true"]')
      const marker = overlay.locator('.draft-marker')
      async function selectTarget() {
        const box = await frame.owner().boundingBox()
        const target = await frame.getByRole('button', { name: 'Review target' }).boundingBox()
        assert.ok(box && target)
        const point = { x: target.x + target.width * 0.24, y: target.y + target.height * 0.45 }
        const samples = [
          { x: target.x + target.width * 0.9, y: target.y + target.height * 0.65 },
          { x: box.x + box.width - 14, y: box.y + box.height - 14 },
        ]
        const baseline = index === 0 ? await samplePreview(client, samples) : undefined
        await client.mouse.click(point.x, point.y)
        return { box, target, point, samples, baseline }
      }
      const { box, target, point, samples, baseline } = await selectTarget()
      const draft = client.getByRole('dialog', { name: 'New comment' })
      await draft.waitFor({ timeout: 12_000 })
      assert.equal(await draft.getByLabel('Display name').count(), 0)
      const comment = draft.getByRole('textbox', { name: 'Comment', exact: true })
      const save = draft.getByRole('button', { name: 'Save', exact: true })
      await outline.waitFor({ state: 'visible' })
      await assertMarkerAt(marker, point)
      const popup = await draft.boundingBox()
      assert.ok(popup && (popup.x >= target.x + target.width || popup.x + popup.width <= target.x
        || popup.y >= target.y + target.height || popup.y + popup.height <= target.y),
        'The comment popup leaves the selected button visible when adjacent space is available.')
      const popupDistance = Math.hypot(Math.max(popup.x - point.x, point.x - popup.x - popup.width, 0),
        Math.max(popup.y - point.y, point.y - popup.y - popup.height, 0))
      assert.ok(popupDistance <= Math.hypot(target.width, target.height) + 32, 'The comment popup opens next to the marker.')
      assert.equal(await save.isEnabled(), false)
      if (baseline) {
        const [bright, dimmed] = await samplePreview(client, samples)
        assert.ok(bright.every((channel, sample) => Math.abs(channel - baseline[0][sample]) <= 18),
          'The selected button retains its original brightness inside the spotlight.')
        assert.ok(dimmed.every((channel, sample) => channel <= baseline[1][sample] - 32),
          'The surrounding preview is visibly darkened.')
        await comment.fill('Discard this text.')
        const selected = frame.getByRole('button', { name: 'Review target' })
        const shift = 40
        await selected.evaluate((button, offset) => { button.style.transform = `translateY(${offset}px)` }, shift)
        await client.waitForFunction(({ original, shift }) =>
          Math.abs(document.querySelector('.comment-draft')?.getBoundingClientRect().top - original - shift) <= 2,
        { original: popup.y, shift })
        await assertMarkerAt(marker, { x: point.x, y: point.y + shift })
        assert.equal(await comment.evaluate((field) => field === document.activeElement), true)
        assert.equal(await comment.inputValue(), 'Discard this text.')
        await selected.evaluate((button) => { button.style.removeProperty('transform') })
        await outline.waitFor({ state: 'visible' })
        await client.mouse.click(2, 2)
        await draft.waitFor({ state: 'hidden' })
        await outline.waitFor({ state: 'hidden' })
        await marker.waitFor({ state: 'hidden' })
        assert.equal(await client.getByText('Discard this text.').count(), 0)
        const blank = { x: box.x + box.width * 0.8, y: box.y + box.height * 0.75 }
        await client.mouse.click(blank.x, blank.y)
        await draft.getByText('General comment', { exact: true }).waitFor()
        await outline.waitFor({ state: 'visible' })
        await assertMarkerAt(marker, blank)
        await comment.press('Escape')
        await draft.waitFor({ state: 'hidden' })
        await outline.waitFor({ state: 'hidden' })
        await marker.waitFor({ state: 'hidden' })
        const selection = await selectTarget()
        await draft.waitFor({ state: 'visible' })
        await assertMarkerAt(marker, selection.point)
        assert.equal(await comment.inputValue(), '')
      }
      await comment.fill(messages[index])
      await outline.waitFor({ state: 'visible' })
      assert.equal(await draft.getByLabel('Request a change').isChecked(), true)
      await save.click()
      await draft.waitFor({ state: 'hidden' })
      await outline.waitFor({ state: 'hidden' })
      await marker.waitFor({ state: 'hidden' })
      await client.getByRole('button', { name: 'Project overview', exact: true }).click()
      await client.getByRole('heading', { name: 'Client launch pages', exact: true }).waitFor()
    }

    const headers = { Authorization: 'Bearer ' + token }
    for (const [index, id] of pageIds.entries()) {
      const response = await client.request.get(origin + '/api/reviews/' + id, { headers })
      assert.equal(response.status(), 200)
      const { threads } = await response.json()
      assert.equal(threads.length, 1)
      assert.equal(threads[0].body, messages[index])
      assert.equal(threads[0].requestsChange, true)
      assert.ok(threads[0].anchor?.elementId)
    }
    const overview = await client.request.get(origin + '/api/portfolios/' + projectId + '/review', { headers })
    assert.deepEqual((await overview.json()).pages.map(({ openComments }) => openComments), [1, 1, 0])

    const request = { name: 'Website group', type: 'website', urls: [fixtureOrigin + '/home', fixtureOrigin + '/about'], idempotencyKey: randomUUID() }
    const create = (body) => owner.evaluate(async (body) => {
      const response = await fetch('/api/portfolios', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      return { status: response.status, data: await response.json() }
    }, body)
    const website = await create(request)
    assert.equal(website.status, 201, JSON.stringify(website.data))
    assert.equal(website.data.portfolio.type, 'website')
    assert.deepEqual(website.data.projects.map(({ name }) => name), ['Home', 'About'])
    const replay = await create(request)
    assert.equal(replay.status, 201)
    assert.equal(replay.data.portfolio.id, website.data.portfolio.id)
    assert.deepEqual(replay.data.projects.map(({ id }) => id), website.data.projects.map(({ id }) => id))
    assert.equal((await create({ ...request, name: 'Different project' })).status, 409)
    assert.equal((await create({ name: 'Duplicate pages', type: 'multiple', urls: [fixtureOrigin + '/home#top', fixtureOrigin + '/home'] })).status, 400)
    const single = await create({ name: 'Standalone page', type: 'single', urls: [fixtureOrigin + '/single'] })
    assert.equal(single.status, 201, JSON.stringify(single.data))
    assert.equal(single.data.projects.length, 1)
    assert.equal((await client.request.get(origin + '/api/reviews/' + single.data.projects[0].id, { headers })).status(), 404)
  }, { serverImport: 'tests/preview-fixture.mjs', importOrigins: fixtureOrigin })
})
