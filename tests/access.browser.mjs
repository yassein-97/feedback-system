import assert from 'node:assert/strict'
import { test } from 'node:test'
import { credentials, withBrowserServer } from './browser-server.mjs'
import { previewFixtureImage } from './fixtures/registered-preview.mjs'

function requestInPage(page, path, { method = 'GET', token, data } = {}) {
  return page.evaluate(async ({ path, method, token, data }) => {
    const response = await fetch(path, {
      method,
      headers: {
        ...(token && { Authorization: 'Bearer ' + token }),
        ...(data && { 'Content-Type': 'application/json' }),
      },
      body: data && JSON.stringify(data),
    })
    return { status: response.status, text: await response.text() }
  }, { path, method, token, data })
}

test('password-protected reviews isolate links, reject a forwarded unlock, and revoke access', { timeout: 65_000 }, async () => {
  await withBrowserServer(async ({ browser, origin }) => {
    const ownerContext = await browser.newContext()
    const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const forwardedContext = await browser.newContext()
    const owner = await ownerContext.newPage()
    await owner.goto(origin)
    await owner.getByRole('textbox', { name: 'Email' }).fill(credentials.email)
    await owner.getByLabel('Password', { exact: true }).fill(credentials.password)
    await owner.getByRole('button', { name: 'Sign in', exact: true }).click()
    await owner.getByRole('button', { name: 'New project', exact: true }).waitFor()

    const write = (path, data) => requestInPage(owner, '/api' + path, { method: 'POST', data })
    async function createPage(name, portfolioId) {
      const result = await write('/projects', { previewId: 'fixture-page', name, portfolioId })
      assert.equal(result.status, 201, result.text)
      return JSON.parse(result.text).project.id
    }
    const first = await createPage('Alpha preview')
    const second = await createPage('Beta preview')
    const inside = await createPage('Alpha details', first)
    const clientName = 'Alpha Client'
    const named = await requestInPage(owner, '/api/portfolios/' + first, {
      method: 'PATCH', data: { name: 'Alpha preview', clientName },
    })
    assert.equal(named.status, 200, named.text)
    await owner.reload()
    await owner.getByRole('button', { name: 'Share Alpha preview', exact: true }).click()
    const share = owner.getByRole('dialog', { name: 'Share review' })
    const password = 'Alpha isolated review password'
    await share.getByLabel('Review password (optional)').fill(password)
    await share.getByRole('button', { name: 'Generate link', exact: true }).click()
    const link = share.getByRole('textbox', { name: 'Client review link' })
    await link.waitFor()
    const sharedUrl = await link.inputValue()
    assert.ok(sharedUrl.startsWith(origin + '/review/' + first + '#'))
    const token = new URL(sharedUrl).hash.slice(1)

    const guest = await guestContext.newPage()
    await guest.goto(sharedUrl)
    await guest.getByRole('heading', { name: 'Unlock review' }).waitFor()
    await guest.getByLabel('Review password').fill('Wrong password')
    await guest.getByRole('button', { name: 'Unlock review' }).click()
    await guest.getByText('The review password is incorrect.').waitFor()
    await guest.getByLabel('Review password').fill(password)
    await guest.getByLabel('Review password').press('Enter')
    await guest.getByRole('main', { name: 'Alpha preview', exact: true }).waitFor()
    await guest.frameLocator('iframe').getByRole('heading', { name: 'Registered preview fixture' }).waitFor()
    await guest.reload()
    await guest.getByRole('main', { name: 'Alpha preview', exact: true }).waitFor()
    assert.equal(await guest.getByRole('button', { name: 'Approve Page', exact: true }).isEnabled(), true)
    const reviewApi = '/api/reviews/' + first
    const readGuest = (path) => requestInPage(guest, path, { token })
    const current = await readGuest(reviewApi)
    assert.equal(current.status, 200, current.text)
    const review = JSON.parse(current.text)
    assert.equal(review.role, 'guest')
    assert.equal(review.canApprove, true)
    assert.equal((await readGuest('/api/reviews/' + second)).status, 404)
    assert.equal((await readGuest('/api/projects')).status, 401)
    assert.equal((await readGuest('/api/projects/' + first + '/approvers')).status, 401)
    assert.equal((await readGuest(reviewApi + '?version=11111111-1111-4111-8111-111111111111')).status, 404)

    const forwarded = await forwardedContext.newPage()
    await forwarded.goto(sharedUrl)
    await forwarded.getByRole('heading', { name: 'Unlock review' }).waitFor()
    assert.equal((await requestInPage(forwarded, reviewApi, { token })).status, 423)
    const approval = { method: 'POST', token,
      data: { versionId: review.activeVersionId, idempotencyKey: '3d483324-444c-4706-9059-b03a7efa1093' } }
    const lockedApproval = await requestInPage(forwarded, reviewApi + '/approve', approval)
    assert.equal(lockedApproval.status, 423, lockedApproval.text)
    assert.equal((await requestInPage(guest, '/api/reviews/' + second + '/approve', approval)).status, 404)
    assert.equal((await requestInPage(forwarded, reviewApi + '/approve', { ...approval, token: undefined })).status, 401)

    await guest.getByRole('button', { name: 'Feedback', exact: true }).tap()
    await guest.locator('#feedback-panel').getByRole('button', { name: 'General comment', exact: true }).tap()
    const draft = guest.getByRole('dialog', { name: 'New comment' })
    assert.equal(await draft.getByLabel('Display name').count(), 0)
    const body = draft.getByRole('textbox', { name: 'Comment', exact: true })
    const save = draft.getByRole('button', { name: 'Save', exact: true })
    assert.equal(await save.isEnabled(), false)
    await body.fill('Keep this draft after a rejected image.')
    await draft.getByRole('checkbox', { name: 'Request a change' }).uncheck()
    await draft.getByLabel('Select attachments').setInputFiles({
      name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('Incomplete image'),
    })
    await save.click()
    await draft.getByText(/Choose a valid PNG, JPG, GIF, or WebP image/).waitFor()
    assert.equal(await body.inputValue(), 'Keep this draft after a rejected image.')
    assert.equal(JSON.parse((await readGuest(reviewApi)).text).threads.length, 0)
    await draft.getByRole('button', { name: 'Remove broken.png' }).click()
    await draft.getByLabel('Select attachments').setInputFiles(previewFixtureImage)
    await body.fill('  ')
    assert.equal(await save.isEnabled(), false)
    assert.equal(JSON.parse((await readGuest(reviewApi)).text).threads.length, 0)
    await body.fill('The replacement image is attached.')
    await save.click()
    await draft.waitFor({ state: 'hidden' })
    const posts = JSON.parse((await readGuest(reviewApi)).text).threads
    assert.equal(posts.length, 1)
    assert.equal(posts[0].body, 'The replacement image is attached.')
    assert.equal(posts[0].author, clientName)
    assert.equal(posts[0].attachments[0].name, 'sample.jpg')
    const attachment = '/attachments/' + posts[0].attachments[0].id
    assert.equal((await readGuest(reviewApi + attachment)).status, 200)
    const staffReview = await ownerContext.newPage()
    await staffReview.goto(origin + '/review/' + first + '?comment=' + posts[0].id)
    await staffReview.getByText('Private staff notes', { exact: true }).click()
    await staffReview.getByText('No private notes yet.').waitFor()
    const privateMessage = 'Private preview feedback for the implementation team.'
    await staffReview.getByRole('textbox', { name: 'Private note', exact: true }).fill(privateMessage)
    await staffReview.getByRole('button', { name: 'Save private note' }).click()
    await staffReview.getByText('Private note saved.').waitFor()
    await staffReview.getByText(privateMessage, { exact: true }).waitFor()
    await guest.goto(origin + '/review/' + first + '?comment=' + posts[0].id + '#' + token)
    await guest.getByRole('heading', { name: 'Feedback', exact: true }).waitFor()
    const feedback = guest.locator('#feedback-panel')
    const reply = feedback.getByRole('form', { name: 'Write a reply', exact: true })
    await reply.waitFor()
    assert.equal(await reply.getByLabel('Display name').count(), 0)
    const replyBody = 'The attachment should make this clear.'
    await reply.getByRole('textbox', { name: 'Reply', exact: true }).fill(replyBody)
    await reply.getByRole('button', { name: 'Post reply', exact: true }).click()
    await feedback.getByText(replyBody, { exact: true }).waitFor()
    assert.deepEqual(await feedback.locator('.message-author').allTextContents(), [clientName, clientName])
    const [postedReply] = JSON.parse((await readGuest(reviewApi)).text).threads[0].replies
    assert.equal(postedReply.author, clientName)
    assert.equal(await guest.getByText('Private staff notes', { exact: true }).count(), 0)
    assert.ok(!(await readGuest(reviewApi)).text.includes(privateMessage))
    const otherShare = await write('/projects/' + second + '/share', {})
    assert.equal(otherShare.status, 201, otherShare.text)
    const otherToken = JSON.parse(otherShare.text).token
    assert.equal((await requestInPage(forwarded, '/api/reviews/' + second + attachment, { token: otherToken })).status, 404)

    await share.getByRole('button', { name: 'Revoke link', exact: true }).click()
    await share.getByText('This review has no active client link.').waitFor()
    await guest.reload()
    await guest.getByRole('heading', { name: 'Review unavailable' }).waitFor()
    assert.equal((await requestInPage(forwarded, reviewApi, { token })).status, 404)
    assert.equal((await requestInPage(guest, reviewApi + '/approve', approval)).status, 404)
    assert.equal((await readGuest(reviewApi + attachment)).status, 404)
    assert.equal((await requestInPage(guest, review.project.preview.path)).status, 404)

    const projectLink = await write('/portfolios/' + first + '/share', { password })
    assert.equal(projectLink.status, 201, projectLink.text)
    const projectToken = JSON.parse(projectLink.text).token
    await guest.goto(origin + '/project/' + first + '#' + projectToken)
    await guest.getByRole('heading', { name: 'Unlock review' }).waitFor()
    await guest.getByLabel('Review password').fill(password)
    await guest.getByRole('button', { name: 'Unlock review' }).click()
    await guest.getByRole('heading', { name: 'Alpha preview', level: 1 }).waitFor()
    await guest.getByRole('heading', { name: 'Alpha details ' + clientName, level: 2, exact: true }).waitFor()
    assert.equal(await guest.getByRole('heading', { name: 'Beta preview' }).count(), 0)
    await guest.getByRole('link', { name: 'Open review for Alpha details' }).click()
    await guest.waitForURL('**/review/' + inside + '?project=' + first + '#*')
    await guest.getByRole('main', { name: 'Alpha details', exact: true }).waitFor()
    await guest.getByRole('button', { name: 'Approve Page', exact: true }).tap()
    await guest.getByRole('dialog', { name: 'Approve Page', exact: true })
      .getByRole('button', { name: 'Confirm approval', exact: true }).tap()
    await guest.getByText('Page approved.', { exact: true }).waitFor()
    const approved = await requestInPage(guest, '/api/reviews/' + inside, { token: projectToken })
    assert.equal(approved.status, 200, approved.text)
    assert.equal(JSON.parse(approved.text).project.workflow.status, 'approved')
  })
})
