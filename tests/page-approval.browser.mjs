import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { credentials, withBrowserServer } from './browser-server.mjs'

const publisher = 'https://preview-fixture.example.com'
const readyTitle = 'All requested changes have been resolved.'
const phoneLayout = ({ width, height }) => width <= 640 || (width <= 960 && width > height && height <= 500)

test('shared reviewers approve the first review and approve a submitted round after feedback is resolved', { timeout: 75_000 }, async () => {
  await withBrowserServer(async ({ browser, origin }) => {
    const owner = await browser.newPage()
    const desktop = { width: 1280, height: 720 }
    const viewports = [desktop, { width: 768, height: 1024 }, { width: 844, height: 390 },
      { width: 390, height: 844 }, { width: 381, height: 844 }, { width: 361, height: 640 }, { width: 320, height: 640 }]
    const context = await browser.newContext({ viewport: desktop, hasTouch: true })
    const client = await context.newPage()
    await client.route(publisher + '/**', (route) => route.abort())
    await owner.goto(origin)
    await owner.getByLabel('Email', { exact: true }).fill(credentials.email)
    await owner.getByLabel('Password', { exact: true }).fill(credentials.password)
    await owner.getByRole('button', { name: 'Sign in', exact: true }).click()
    await owner.getByRole('heading', { name: 'Projects', exact: true }).waitFor()

    async function call(page, path, { method = 'GET', body, token, expected = 200 } = {}) {
      const result = await page.evaluate(async ({ path, method, body, token }) => {
        const response = await fetch('/api' + path, {
          method, headers: { ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: 'Bearer ' + token }) },
          body: body && JSON.stringify(body),
        })
        return { status: response.status, data: response.status === 204 ? null : await response.json() }
      }, { path, method, body, token })
      assert.equal(result.status, expected, JSON.stringify(result.data))
      return result.data
    }

    const { project } = await call(owner, '/projects', { method: 'POST', body: { name: 'Campaign landing', previewId: 'fixture-page' }, expected: 201 })
    const { project: initial } = await call(owner, '/projects', { method: 'POST',
      body: { name: 'Campaign offer', previewUrl: publisher + '/campaign-offer', portfolioId: project.portfolioId }, expected: 201 })
    const { project: sibling } = await call(owner, '/projects', { method: 'POST',
      body: { name: 'Campaign thank-you', previewId: 'fixture-page', portfolioId: project.portfolioId }, expected: 201 })
    const portfolio = '/portfolios/' + project.portfolioId
    const { token } = await call(owner, portfolio + '/share', { method: 'POST', body: {}, expected: 201 })
    const toolbar = client.getByRole('region', { name: 'Review controls', exact: true })
    const workspace = client.getByRole('main')
    const approveButton = toolbar.getByRole('button', { name: 'Approve Page', exact: true })
    const feedbackButton = toolbar.getByRole('button', { name: 'Feedback', exact: true })
    const resolutionToast = client.getByRole('alert').filter({ has: client.getByText(readyTitle, { exact: true }) })
    const dismissToast = resolutionToast.getByRole('button', { name: 'Dismiss review notification', exact: true })
    const previewOptions = toolbar.getByRole('button', { name: 'Preview options', exact: true })
    const reviewMode = toolbar.getByRole('group', { name: 'Review mode', exact: true })

    async function assertPhoneDecisionLayout(notice) {
      assert.equal(await previewOptions.count(), 0)
      const footer = await toolbar.boundingBox()
      const message = await notice.boundingBox()
      const approval = await approveButton.boundingBox()
      assert.ok(footer && message && approval)
      assert.ok(Math.abs(message.x + message.width / 2 - (footer.x + footer.width / 2)) <= 2,
        'The comments message is horizontally centered across the mobile toolbar')
      assert.equal(await notice.evaluate((element) => getComputedStyle(element).textAlign), 'center')
      const hitTargets = []
      for (const name of ['Project overview', 'Browse', 'Comment', 'Feedback', 'Approve Page']) {
        const control = await toolbar.getByRole('button', { name, exact: true }).boundingBox()
        assert.ok(control && control.width >= 43 && control.height >= 43, `${name} retains its touch target`)
        assert.ok(control.x >= footer.x && control.x + control.width <= footer.x + footer.width + 1, `${name} fits in the toolbar`)
        assert.ok(Math.abs(control.y + control.height / 2 - (approval.y + approval.height / 2)) <= 1, `${name} is in the approval button row`)
        assert.ok(message.y >= control.y + control.height - 1, `The comments message is below ${name}`)
        assert.ok(hitTargets.every((other) => control.x >= other.x + other.width - 1 || control.x + control.width <= other.x + 1),
          `${name} does not overlap any other control at ${footer.width}px`)
        hitTargets.push(control)
      }
    }

    async function approvePage(path, optionalFeedback = false) {
      await approveButton.click()
      const approval = client.getByRole('dialog', { name: 'Approve Page', exact: true })
      await approval.waitFor()
      assert.equal((await call(client, path, { token })).project.workflow.approvedAt, null)
      if (optionalFeedback) await approval.getByRole('checkbox', { name: /I acknowledge 1 open comment/ }).check()
      await approval.getByRole('button', { name: 'Confirm approval', exact: true }).click()
      await approval.waitFor({ state: 'hidden' })
      const approved = await call(client, path, { token })
      assert.equal(approved.project.workflow.status, 'approved')
      return approved
    }

    await client.goto(origin + '/project/' + project.portfolioId + '#' + token)
    await client.getByRole('link', { name: 'Open review for Campaign offer', exact: true }).click()
    await approveButton.waitFor()
    assert.equal(await approveButton.isEnabled(), true)
    assert.equal(await client.getByText(/captured version is required|approval requires a captured version/i).count(), 0)
    assert.equal(await toolbar.getByText(/a verified approver needs to approve this page/i).count(), 0)
    assert.equal(await toolbar.getByRole('button', { name: 'Verify identity', exact: true }).count(), 0)
    assert.equal(await resolutionToast.count(), 0)
    const initialPath = '/reviews/' + initial.id
    const initialReview = await call(client, initialPath, { token })
    assert.equal(initialReview.version.available, false, 'The imported page has no captured build.')
    assert.equal(initialReview.canApprove, true)
    assert.equal(initialReview.threads.length, 0)
    await client.setViewportSize({ width: 390, height: 844 })
    await approvePage(initialPath)
    assert.equal((await call(client, initialPath, { token })).threads.length, 0)
    await client.setViewportSize(desktop)
    await client.getByRole('button', { name: 'Project overview', exact: true }).click()
    await client.getByText('1 of 3 pages approved', { exact: true }).waitFor()
    await client.getByRole('link', { name: 'Open review for Campaign landing', exact: true }).click()
    const path = '/reviews/' + project.id
    const readReview = () => call(client, path, { token })
    const { id: first } = await call(client, path + '/comments', { method: 'POST', token, expected: 201,
      body: { body: 'Please adjust the introduction.', anchor: null, requestsChange: true, versionId: project.activeVersionId, idempotencyKey: randomUUID() } })
    assert.equal((await readReview()).project.workflow.status, 'changes_requested')
    const approvalTooltip = toolbar.getByRole('tooltip')
    await approveButton.and(toolbar.locator('[aria-disabled="true"]')).waitFor()
    assert.equal(await approveButton.isDisabled(), true)
    assert.equal(await toolbar.getByText('1 required comment open', { exact: true }).isVisible(), false)
    for (const viewport of viewports) {
      await client.setViewportSize(viewport)
      const approval = await approveButton.boundingBox()
      const feedback = await feedbackButton.boundingBox()
      assert.ok(approval && feedback)
      assert.ok(Math.abs(approval.y - feedback.y) <= 1 && Math.abs(approval.height - feedback.height) <= 1,
        'The disabled approval button stays aligned with Feedback')
    }
    const mobileApproval = await approveButton.boundingBox()
    assert.ok(mobileApproval)
    await client.touchscreen.tap(mobileApproval.x + mobileApproval.width / 2, mobileApproval.y + mobileApproval.height / 2)
    await approvalTooltip.waitFor()
    const tooltipBounds = await approvalTooltip.boundingBox()
    assert.ok(tooltipBounds && tooltipBounds.y + tooltipBounds.height <= mobileApproval.y + 1
      && tooltipBounds.x >= 0 && tooltipBounds.x + tooltipBounds.width <= client.viewportSize().width)
    await toolbar.getByRole('button', { name: 'Browse', exact: true }).tap()
    await approvalTooltip.waitFor({ state: 'hidden' })

    await client.setViewportSize(desktop)
    await approveButton.hover()
    await approvalTooltip.waitFor()
    assert.equal(await approvalTooltip.innerText(), '1 required comment open')
    assert.equal(await approveButton.getAttribute('aria-describedby'), await approvalTooltip.getAttribute('id'))
    await client.keyboard.press('Escape')
    await approvalTooltip.waitFor({ state: 'hidden' })
    await approveButton.click({ force: true })
    await approvalTooltip.waitFor()
    assert.equal(await client.getByRole('dialog', { name: 'Approve Page', exact: true }).count(), 0)
    await feedbackButton.focus()
    await client.keyboard.press('Tab')
    assert.equal(await approveButton.evaluate((button) => button === document.activeElement), true)
    await approvalTooltip.waitFor()
    await client.keyboard.press('Escape')
    await approvalTooltip.waitFor({ state: 'hidden' })
    await client.keyboard.press('Enter')
    await approvalTooltip.waitFor()
    assert.equal(await client.getByRole('dialog', { name: 'Approve Page', exact: true }).count(), 0)

    await feedbackButton.click()
    const reviewDetails = client.getByRole('region', { name: 'Review details', exact: true })
    await reviewDetails.waitFor()
    assert.equal(await previewOptions.count(), 0)
    assert.equal(await client.getByRole('button', { name: /^(Submit changes|Version history|Reload preview)$/i }).count(), 0)
    await client.getByRole('button', { name: 'Close feedback', exact: true }).press('Escape')
    await reviewDetails.waitFor({ state: 'hidden' })
    const resolve = (id) => call(owner, path + '/comments/' + id, { method: 'PATCH',
      body: { status: 'resolved', versionId: project.activeVersionId } })
    await resolve(first)
    await resolutionToast.waitFor({ timeout: 15_000 })
    assert.equal(await resolutionToast.getByText('Please review the updated page.', { exact: true }).isVisible(), true)
    assert.equal(await resolutionToast.locator('.swal2-icon.swal2-success').getByText('✓', { exact: true }).isVisible(), true)
    for (const viewport of viewports) {
      await client.setViewportSize(viewport)
      const phone = phoneLayout(viewport)
      assert.equal(await previewOptions.count(), 0)
      const footer = await toolbar.boundingBox()
      const preview = await workspace.boundingBox()
      const toast = await resolutionToast.boundingBox()
      const close = await dismissToast.boundingBox()
      const mode = await reviewMode.boundingBox()
      assert.equal(await client.getByRole('region', { name: 'Review controls', exact: true }).count(), 1)
      assert.ok(footer && preview, 'The toolbar and preview workspace are visible')
      assert.ok(Math.abs(footer.y + footer.height - viewport.height) <= 1, 'The toolbar reaches the bottom of the viewport')
      assert.ok(Math.abs(footer.y - (preview.y + preview.height)) <= 1, 'The preview extends to the toolbar')
      assert.ok(toast && toast.x >= 0 && toast.y >= preview.y && Math.abs(toast.x + toast.width - (viewport.width - 20)) <= 2,
        'The toast is inside the viewport near the right edge')
      assert.ok(Math.abs(toast.y + toast.height - (footer.y - 20)) <= 2, 'The toast floats above the bottom toolbar')
      assert.ok(close && close.x >= 0 && close.y >= 0 && close.width >= 44 && close.height >= 44,
        'The close button fits within the viewport and retains its touch target')
      assert.ok(mode && Math.abs(mode.x + mode.width / 2 - (footer.x + footer.width / 2)) <= 2,
        'Browse and Comment are horizontally centered in the bottom toolbar')
      assert.equal(await client.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      const names = ['Browse', 'Comment', 'Feedback', 'Approve Page']
      if (!phone) names.push('Desktop', 'Mobile')
      for (const name of names) {
        const button = await toolbar.getByRole('button', { name, exact: true }).boundingBox()
        assert.ok(button && button.x >= 0 && button.x + button.width <= viewport.width + 1, `${name} is within the viewport`)
        assert.ok(toast.y + toast.height <= button.y + 1, `The toast leaves ${name} unobstructed`)
        if (phone) assert.ok(button.height >= 44, `${name} has a full-height touch target`)
      }
      assert.equal(await toolbar.getByRole('group', { name: 'Preview viewport' }).isVisible(), !phone)
    }
    await client.setViewportSize(desktop)
    const footerWithToast = await toolbar.boundingBox()
    const previewWithToast = await workspace.boundingBox()
    await toolbar.getByRole('button', { name: 'Project overview', exact: true }).focus()
    await client.keyboard.press('Shift+Tab')
    assert.equal(await dismissToast.evaluate((button) => document.activeElement === button), true)
    await client.keyboard.press('Enter')
    await resolutionToast.waitFor({ state: 'detached', timeout: 5_000 })
    assert.deepEqual(await toolbar.boundingBox(), footerWithToast)
    assert.deepEqual(await workspace.boundingBox(), previewWithToast)
    assert.equal(await approveButton.evaluate((button) => document.activeElement === button), true)
    assert.equal((await readReview()).project.workflow.status, 'awaiting_review')
    assert.equal((await readReview()).project.workflow.approvedAt, null)

    assert.equal(await client.getByText('Request More Changes', { exact: true }).count(), 0)
    await toolbar.getByRole('button', { name: 'Browse', exact: true }).click()
    await toolbar.getByRole('button', { name: 'Comment', exact: true }).click()
    const before = await readReview()
    assert.equal(before.threads.length, 1)
    assert.equal(before.project.workflow.status, 'awaiting_review')
    await client.frameLocator('iframe[title$=" preview"]').getByRole('heading', { level: 1 }).click()
    const draft = client.getByRole('dialog', { name: 'New comment' })
    await draft.getByRole('textbox', { name: 'Comment', exact: true }).fill('The heading needs another change.')
    await draft.getByRole('button', { name: 'Save', exact: true }).click()
    await draft.waitFor({ state: 'hidden' })
    const changed = await readReview()
    assert.equal(changed.project.workflow.status, 'changes_requested')
    const second = changed.threads.find(({ body }) => body === 'The heading needs another change.')
    assert.ok(second?.anchor)
    await call(client, path + '/comments', { method: 'POST', token, expected: 201,
      body: { body: 'Optional wording suggestion.', anchor: null, requestsChange: false, versionId: project.activeVersionId,
        idempotencyKey: randomUUID() } })

    // Existing submitted rounds should become approvable when staff resolve the last request.
    const submitted = await call(client, path + '/round/submit', { method: 'POST', token,
      body: { versionId: project.activeVersionId, idempotencyKey: randomUUID() } })
    assert.equal(submitted.round.state, 'submitted')
    assert.equal(submitted.canApprove, false)
    await client.reload()
    await toolbar.waitFor()
    assert.equal(await approveButton.count() > 0 && await approveButton.isEnabled(), false)

    await resolve(second.id)
    await resolutionToast.waitFor({ timeout: 15_000 })
    assert.equal(await approveButton.isEnabled(), true)
    assert.equal(await toolbar.getByRole('button', { name: 'Comment', exact: true }).isDisabled(), true)
    assert.equal(await client.getByText('Request More Changes', { exact: true }).count(), 0)
    await client.setViewportSize({ width: 320, height: 640 })
    await assertPhoneDecisionLayout(toolbar.getByText('1 optional comment open', { exact: true }))
    await dismissToast.tap()
    await resolutionToast.waitFor({ state: 'detached', timeout: 5_000 })
    await client.setViewportSize(desktop)

    await call(client, path + '/approve', { method: 'POST', token, expected: 409,
      body: { versionId: submitted.activeVersionId, idempotencyKey: randomUUID() } })
    const approved = await approvePage(path, true)
    assert.equal(approved.activeVersionId, submitted.activeVersionId)
    assert.equal(approved.round.id, submitted.round.id)
    assert.equal(approved.round.state, 'approved')
    assert.deepEqual(approved.versions.map(({ id }) => id), submitted.versions.map(({ id }) => id))
    await client.getByRole('button', { name: 'Project overview', exact: true }).click()
    await client.getByText('2 of 3 pages approved', { exact: true }).waitFor()
    const overview = await call(client, portfolio + '/review', { token })
    assert.deepEqual(Object.fromEntries(overview.pages.map(({ id, reviewStatus }) => [id, reviewStatus])), {
      [project.id]: 'approved', [initial.id]: 'approved', [sibling.id]: 'awaiting_review',
    })
    await owner.reload()
    const approvedRow = owner.getByRole('row').filter({ has: owner.getByRole('button', { name: 'Open Page for Campaign landing', exact: true }) })
    await approvedRow.getByText('Approved', { exact: true }).waitFor()
    const siblingRow = owner.getByRole('row').filter({ has: owner.getByRole('button', { name: 'Open Page for Campaign thank-you', exact: true }) })
    await siblingRow.getByText('Awaiting Review', { exact: true }).waitFor()
  }, { importOrigins: publisher, serverImport: 'tests/preview-fixture.mjs' })
})
