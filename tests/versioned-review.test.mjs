import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import express from 'express'
import { previewsFixtureDirectory } from './fixtures/registered-preview.mjs'

test('legacy migration and versioned review API preserve history, reject stale changes, and serialize decisions', { timeout: 50_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'rmc-lifecycle-test-'))
  const localPreviews = join(root, 'previews')
  cpSync(previewsFixtureDirectory, localPreviews, { recursive: true })
  const makeId = randomUUID
  const legacyId = makeId()
  const legacyComment = makeId()
  const date = '2026-06-04T00:00:00.000Z'
  const dbPath = join(root, 'margin.sqlite')
  const old = new DatabaseSync(dbPath)
  old.exec('CREATE TABLE migrations (name TEXT PRIMARY KEY) STRICT')
  for (const filename of ['001_initial','002_imported_previews','003_thumbnails_and_feedback_management',
    '004_interactive_previews','005_review_status_lookup','006_review_identity_and_attachments','007_review_workflow']) {
    const name = filename + '.sql'
    old.exec(readFileSync('server/migrations/' + name, 'utf8'))
    old.prepare('INSERT INTO migrations VALUES (?)').run(name)
  }
  old.prepare("INSERT INTO previews (id,name) VALUES ('demo','Retired preview')").run()
  old.prepare(`INSERT INTO projects (id,name,preview_id,created_at,review_status,approved_at,approved_by)
    VALUES (?,'Prior project','demo',?,'approved',?,'Prior reviewer')`).run(legacyId, date, date)
  old.prepare(`INSERT INTO comments (id,project_id,number,author,is_owner,body,created_at)
    VALUES (?,?,1,'Prior reviewer',0,'Preserve this',?)`).run(legacyComment, legacyId, date)
  old.close()

  delete process.env.TURSO_DATABASE_URL
  delete process.env.TURSO_AUTH_TOKEN
  delete process.env.VERCEL
  Object.assign(process.env, {
    STORAGE_DIR: root, PREVIEWS_DIR: localPreviews, NODE_ENV: 'test', OWNER_EMAIL: 'review-owner@example.test',
    OWNER_PASSWORD_HASH: 'scrypt:' + '0'.repeat(32) + ':' + '0'.repeat(128), GOOGLE_CLIENT_ID: 'local-identity-fixture',
  })
  const { api } = await import('../server/api.ts')
  const { db, insertImportedPage, transaction } = await import('../server/database.ts')
  const { hash, newToken, openSession } = await import('../server/auth.ts')
  const { reviewerEmailHash } = await import('../server/google-identity.ts')
  const { recordAudit, correlateRequest } = await import('../server/audit.ts')
  const { ApiError } = await import('../server/http.ts')
  const { serveVersionFile } = await import('../server/preview-access.ts')
  const { captureVersionThumbnail } = await import('../server/thumbnails.ts')
  const app = express()
  app.set('trust proxy', 'loopback')
  app.use('/api', express.json(), correlateRequest, api)
  app.get('/previews/_versions/:versionId/:ticket/{*asset}', serveVersionFile)
  app.post('/test-owner', async (req, res) => { await openSession(req, res); res.sendStatus(204) })
  app.use((error, _req, res, next) => {
    if (error instanceof ApiError) res.status(error.status).json({ error: error.message })
    else next(error)
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const ownerCookie = (await fetch(origin + '/test-owner', { method: 'POST' })).headers.get('set-cookie').split(';')[0]
  const guestCookie = 'rmc_guest=' + newToken()
  async function call(path, { token, cookie = token ? guestCookie : ownerCookie, method = 'GET', body, status = 200, ip } = {}) {
    const result = await fetch(origin + '/api' + path, { method, headers: {
      ...(cookie && { Cookie: cookie }), ...(token && { Authorization: 'Bearer ' + token }),
      ...(ip && { 'X-Forwarded-For': ip }),
      ...(body && { 'Content-Type': 'application/json' }),
    }, body: body && JSON.stringify(body) })
    const text = await result.text()
    assert.equal(result.status, status, `${method} ${path}: ${text}`)
    return text ? JSON.parse(text) : undefined
  }
  const staff = (path, body, status = 204, method = 'POST') => call(path, { method, body, status })
  async function identity(email, name) {
    const token = newToken()
    const subject = hash('test/google/' + email)
    // Seed the session produced by verified Google sign-in. The OAuth network exchange is outside this test.
    await db.prepare(`INSERT INTO google_guest_sessions (token_hash,client_id,subject_hash,display_name,expires_at,email_hash)
      VALUES (?,?,?,?,?,?)`).run(hash(token), 'local-identity-fixture', subject, name, Date.now() + 60_000, reviewerEmailHash(email))
    return guestCookie + '; rmc_google=' + token
  }

  try {
    const legacy = await call('/reviews/' + legacyId)
    assert.equal(legacy.version.legacy, true)
    assert.equal(legacy.version.available, false)
    assert.equal(legacy.project.workflow.approvedAt, date)
    assert.equal(legacy.version.legacyApprovedAt, date)
    assert.equal(legacy.version.legacyApprovedBy, 'Prior reviewer')
    assert.equal(legacy.canRevoke, false)
    assert.equal(legacy.threads[0].id, legacyComment)
    assert.equal((await db.prepare('SELECT COUNT(*) total FROM approval_decisions').get()).total, 0)
    const legacyPath = '/reviews/' + legacyId
    const legacyDraft = await staff(legacyPath + '/versions', { name: 'Preserved replacement', previewId: 'fixture-page' }, 201)
    await staff(legacyPath + '/versions/' + legacyDraft.id + '/activate', { expectedActive: legacy.version.id })
    const prior = await call(legacyPath + '?version=' + legacy.version.id)
    assert.equal(prior.version.legacyApprovedAt, date)
    assert.equal(prior.version.status, 'approved')
    assert.equal(prior.readOnly, true)
    assert.equal((await call(legacyPath)).project.workflow.status, 'awaiting_review')

    const { project } = await staff('/projects', { name: 'Launch', previewId: 'fixture-page' }, 201)
    const projectPath = '/projects/' + project.id
    const path = '/reviews/' + project.id
    const { project: secondPage } = await staff('/projects', { name: 'Second page', previewId: 'fixture-page', portfolioId: project.portfolioId }, 201)
    const secondPath = '/reviews/' + secondPage.id
    const current = await call(path)
    const version1 = current.version.id
    const { token } = await staff(projectPath + '/share', {}, 201)
    const guest = (url, body, status = 200, method = 'POST', cookie = guestCookie) => call(url, { token, cookie, method, body, status })
    const view = () => call(path, { token })
    const firstPreview = (await view()).project.preview.path
    assert.equal((await fetch(origin + firstPreview)).status, 200)
    const beforeBuild = await (await fetch(origin + firstPreview + 'fixture.css')).text()
    assert.equal((await fetch(origin + '/previews/_versions/' + version1 + '/' + newToken() + '/')).status, 404)

    const required = { versionId: version1, author: 'Untrusted request author', anchor: { elementId: 'hero-heading', x: 50, y: 25 },
      context: { width: 393, height: 852, scrollX: 0, scrollY: 100, browser: 'Chromium' }, requestsChange: true, body: 'Improve hero', idempotencyKey: makeId() }
    const feedback = await guest(path + '/comments', required, 201)
    assert.equal(feedback.threads.find(({ id }) => id === feedback.id).author, 'Client reviewer')
    const duplicate = await guest(path + '/comments', required, 201)
    assert.equal(duplicate.id, feedback.id)
    await guest(path + '/comments', { ...required, body: 'Different request' }, 409)
    const optional = await guest(path + '/comments', { ...required, body: 'Optional note', requestsChange: false, idempotencyKey: makeId() }, 201)
    await guest(path + '/comments/' + optional.id + '/text', { versionId: version1, body: 'Reworded note' }, 200, 'PATCH')
    const deleted = await guest(path + '/comments', { ...required, body: 'Delete me', requestsChange: false, idempotencyKey: makeId() }, 201)
    await guest(path + '/comments/' + deleted.id, { versionId: version1 }, 200, 'DELETE')
    assert.ok((await db.prepare('SELECT deleted_at FROM comments WHERE id = ?').get(deleted.id)).deleted_at)
    assert.equal((await db.prepare('SELECT COUNT(*) total FROM message_revisions').get()).total, 2)

    const firstEmail = 'reviewer.one@gmail.com'
    const secondEmail = 'reviewer.two@gmail.com'
    const firstIdentity = await identity(firstEmail, 'Approver One')
    const secondIdentity = await identity(secondEmail, 'Approver Two')
    await staff(projectPath + '/approvers', { emails: [firstEmail, secondEmail], required: 2, revision: 0 }, 200, 'PATCH')
    await staff('/projects/' + secondPage.id + '/approvers', { emails: [secondEmail], required: 1, revision: 0 }, 200, 'PATCH')
    const secondGrant = await staff('/projects/' + secondPage.id + '/share', {}, 201)
    await call(secondPath, { token, status: 404 })
    await call(path, { token: secondGrant.token, status: 404 })
    const initialApproval = { versionId: secondPage.activeVersionId, idempotencyKey: makeId() }
    await call(secondPath + '/approve', { token, method: 'POST', body: initialApproval, status: 404 })
    await call(secondPath + '/approve', { method: 'POST', body: initialApproval, status: 403 })
    const firstVisit = await fetch(origin + '/api' + secondPath + '/approve', { method: 'POST', headers: {
      Authorization: 'Bearer ' + secondGrant.token, 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.37',
    }, body: JSON.stringify(initialApproval) })
    assert.equal(firstVisit.status, 200)
    const firstVisitCookie = firstVisit.headers.get('set-cookie').split(';')[0]
    assert.match(firstVisitCookie, /^rmc_guest=/)
    const secondDecision = await firstVisit.json()
    assert.equal(secondDecision.workflow.status, 'approved')
    assert.equal(secondDecision.workflow.approvedBy, 'Client reviewer')
    assert.deepEqual(secondDecision.approvalProgress, { count: 1, required: 1 })
    assert.equal((await call(secondPath, { token: secondGrant.token, cookie: firstVisitCookie })).canRevoke, true)
    await staff('/portfolios/' + project.portfolioId, { name: 'Launch', clientName: 'Launch Client' }, 200, 'PATCH')
    const verifiedReply = await guest(path + '/comments/' + feedback.id + '/replies', {
      versionId: version1, body: 'Verified reviewer response', author: required.author,
    }, 201, 'POST', firstIdentity)
    assert.equal(verifiedReply.threads.find(({ id }) => id === feedback.id).replies[0].author, 'Approver One')
    const projectGrant = await staff('/portfolios/' + project.portfolioId + '/share', {}, 201)
    const projectView = () => call('/portfolios/' + project.portfolioId + '/review', { token: projectGrant.token })
    const projectReview = await projectView()
    assert.equal(projectReview.pages.length, 2)
    assert.equal(projectReview.approvedPages, 1)
    assert.equal(projectReview.clientName, 'Launch Client')
    assert.equal(projectReview.pages.find(({ id }) => id === project.id).createdAt, project.createdAt)
    assert.equal((await view()).project.workflow.status, 'changes_requested')
    await guest(path + '/approve', { versionId: version1, idempotencyKey: makeId() }, 409)
    await guest(path + '/approve', { versionId: version1, idempotencyKey: makeId() }, 409, 'POST', firstIdentity)
    const signoffPath = path + '/device-signoffs'
    const signoff = { versionId: version1, width: 393, height: 852, idempotencyKey: makeId() }
    const handset = { width: signoff.width, height: signoff.height, count: 1 }
    assert.equal((await view()).canSignoff, false)
    assert.equal((await call(path, { token, cookie: firstIdentity })).canSignoff, true)
    await guest(signoffPath, signoff, 403)
    await staff(signoffPath, signoff, 403)
    await guest(signoffPath, { ...signoff, width: -1 }, 400, 'POST', firstIdentity)
    const signed = await guest(signoffPath, signoff, 201, 'POST', firstIdentity)
    assert.deepEqual(signed.deviceSignoffs, [handset])
    assert.equal((await guest(signoffPath, signoff, 201, 'POST', firstIdentity)).id, signed.id)
    assert.equal((await guest(signoffPath, { ...signoff, idempotencyKey: makeId() }, 201, 'POST', firstIdentity)).id, signed.id)
    assert.equal((await view()).project.workflow.status, 'changes_requested')
    assert.equal((await view()).approvalProgress.count, 0)
    await staff(path + '/round', { action: 'pause', reason: 'Client requested a pause', versionId: version1 }, 204, 'PATCH')
    await guest(signoffPath, { ...signoff, width: 768, idempotencyKey: makeId() }, 409, 'POST', firstIdentity)
    await guest(path + '/comments', { ...required, idempotencyKey: makeId() }, 409)
    await staff(path + '/round', { action: 'resume', reason: 'Ready', versionId: version1 }, 204, 'PATCH')
    await db.prepare('UPDATE review_rounds SET due_at = ? WHERE version_id = ?').run(date, version1)
    assert.equal((await view()).round.state, 'overdue')
    await guest(path + '/comments', { ...required, idempotencyKey: makeId() }, 409)
    await staff(path + '/round', { action: 'deadline', dueAt: null, reason: 'Owner extended review', versionId: version1 }, 204, 'PATCH')
    const submit = { versionId: version1, idempotencyKey: makeId() }
    await guest(path + '/round/submit', submit)
    await guest(path + '/comments/' + feedback.id + '/text', { versionId: version1, body: 'Update locked thread' }, 409, 'PATCH')
    const submittedDecision = { versionId: version1, idempotencyKey: makeId(), acknowledgeOpen: true }
    const approveSubmitted = (body, cookie = guestCookie, status = 200) => call(path + '/approve', {
      token, cookie, method: 'POST', body, status, ip: '203.0.113.39',
    })
    assert.equal((await view()).canApprove, false)
    await approveSubmitted(submittedDecision, guestCookie, 409)
    const notesPath = projectPath + '/versions/' + version1 + '/comments/' + feedback.id + '/notes'
    const noteBody = 'Private implementation note <budget review>'
    const note = { body: noteBody, idempotencyKey: makeId() }
    await guest(notesPath, undefined, 401, 'GET')
    await guest(notesPath, note, 401)
    await call(notesPath, { token, cookie: ownerCookie, status: 401 })
    await staff(notesPath, { body: ' ', idempotencyKey: makeId() }, 400)
    const written = await staff(notesPath, note, 201)
    assert.equal((await staff(notesPath, note, 201)).id, written.id)
    assert.equal((await call(notesPath)).notes[0].body, noteBody)
    assert.equal((await call(notesPath)).notes.length, 1)
    assert.ok(!JSON.stringify(await view()).includes(noteBody))
    assert.ok(!JSON.stringify(await db.prepare(`SELECT after_json FROM audit_events WHERE action = 'internal_note.created'`).all()).includes(noteBody))
    await staff(path + '/comments/' + feedback.id, { status: 'resolved', versionId: version1 }, 200, 'PATCH')
    const activePage = (await projectView()).pages.find(({ id }) => id === project.id)
    assert.equal(activePage.commentCount, 2)
    assert.equal(activePage.openComments, 1)
    const readyToApprove = await view()
    assert.equal(readyToApprove.readOnly, true)
    assert.equal(readyToApprove.round.state, 'submitted')
    assert.equal(readyToApprove.readyForDecision, true)
    assert.equal(readyToApprove.canApprove, true)
    assert.equal(readyToApprove.project.workflow.status, 'awaiting_review')
    assert.equal(readyToApprove.project.workflow.approvedAt, null)
    assert.equal((await call(path)).canApprove, false)
    await approveSubmitted({ ...submittedDecision, acknowledgeOpen: false }, guestCookie, 409)
    const concurrentDecision = { ...submittedDecision, idempotencyKey: makeId() }
    const [submittedApproval, repeatedApproval] = await Promise.all([
      approveSubmitted(submittedDecision), approveSubmitted(concurrentDecision),
    ])
    assert.deepEqual(submittedApproval.approvalProgress, { count: 1, required: 1 })
    assert.equal(repeatedApproval.id, submittedApproval.id)
    assert.equal((await approveSubmitted(submittedDecision)).id, submittedApproval.id)
    await approveSubmitted({ ...submittedDecision, idempotencyKey: makeId() }, secondIdentity, 409)
    assert.equal((await call(path, { token, cookie: secondIdentity })).canRevoke, false)
    assert.equal(submittedApproval.activeVersionId, version1)
    assert.equal(submittedApproval.round.id, readyToApprove.round.id)
    assert.equal(submittedApproval.round.state, 'approved')
    assert.equal(submittedApproval.workflow.status, 'approved')
    assert.equal((await db.prepare('SELECT COUNT(*) total FROM approval_decisions WHERE version_id = ?').get(version1)).total, 1)
    assert.equal((await db.prepare('SELECT COUNT(*) total FROM version_approvals WHERE version_id = ?').get(version1)).total, 0)
    await staff(path + '/approval/revoke', { versionId: version1, reason: 'Continue testing revision handling' }, 200)
    await staff(path + '/comments/' + feedback.id, { status: 'open', versionId: version1 }, 200, 'PATCH')

    const stylesheet = join(localPreviews, 'fixture-page', 'fixture.css')
    writeFileSync(stylesheet, beforeBuild + '\nbody { background: red }')
    const draftRequest = { name: 'Updated design', previewId: 'fixture-page', idempotencyKey: makeId() }
    const [next, competing] = await Promise.all([
      staff(path + '/versions', draftRequest, 201),
      staff(path + '/versions', { name: 'Competing update', previewId: 'fixture-page' }, 201),
    ])
    assert.equal((await staff(path + '/versions', draftRequest, 201)).id, next.id)
    await staff(path + '/versions', { ...draftRequest, name: 'Different draft' }, 409)
    assert.equal(await (await fetch(origin + firstPreview + 'fixture.css')).text(), beforeBuild)
    await staff(path + '/versions/' + next.id + '/activate', { expectedActive: version1 })
    await staff(path + '/versions/' + competing.id + '/activate', { expectedActive: version1 }, 409)
    const historical = await call(path + '?version=' + version1, { token })
    assert.equal(historical.readOnly, true)
    assert.deepEqual(historical.deviceSignoffs, [handset])
    assert.deepEqual((await view()).deviceSignoffs, [])
    await guest(signoffPath, { ...signoff, idempotencyKey: makeId() }, 409, 'POST', firstIdentity)
    await staff(notesPath, { ...note, idempotencyKey: makeId() }, 409)
    const carriedNotePath = projectPath + '/versions/' + next.id + '/comments/' + feedback.id + '/notes'
    assert.deepEqual((await call(carriedNotePath)).notes, [])
    await staff(carriedNotePath, { ...note, idempotencyKey: makeId() }, 201)
    await call('/projects/' + legacyId + '/versions/' + version1 + '/comments/' + feedback.id + '/notes', { status: 404 })
    assert.equal(historical.threads.find(({ id }) => id === feedback.id).status, 'open')
    assert.equal((await view()).threads.find(({ id }) => id === feedback.id).originVersionId, version1)
    assert.equal((await guest(path + '/comments', required, 201)).id, feedback.id)
    const moved = { elementId: 'hero-cta', x: 25, y: 75, stable: true }
    await staff(path + '/comments/' + feedback.id + '/anchor', { versionId: next.id, anchor: moved,
      context: { width: 768, height: 1024, scrollX: 0, scrollY: 200 } }, 200, 'PATCH')
    const relocated = (await view()).threads.find(({ id }) => id === feedback.id)
    assert.deepEqual(relocated.anchor, moved)
    assert.equal(relocated.context.width, 393)
    assert.equal(relocated.anchorContext.width, 768)
    assert.equal((await call(path + '?version=' + version1, { token })).threads.find(({ id }) => id === feedback.id).anchor.elementId, 'hero-heading')
    await staff(path + '/comments/' + feedback.id, { status: 'resolved', versionId: next.id }, 200, 'PATCH')
    assert.equal((await call(path + '?version=' + version1, { token })).threads.find(({ id }) => id === feedback.id).status, 'open')
    const revisedPage = (await projectView()).pages.find(({ id }) => id === project.id)
    assert.equal(revisedPage.commentCount, 2)
    assert.equal(revisedPage.openComments, 1)
    const ready = await view()
    assert.equal(ready.project.workflow.status, 'awaiting_review')
    assert.equal(ready.readyForDecision, true)
    assert.equal(ready.mandatoryOpen, 0)
    assert.equal(ready.project.workflow.approvedAt, null)

    const decision = { versionId: next.id, idempotencyKey: makeId(), acknowledgeOpen: true }
    await guest(path + '/approve', { ...decision, acknowledgeOpen: false }, 409, 'POST', firstIdentity)
    const done = await guest(path + '/approve', decision, 200, 'POST', firstIdentity)
    assert.equal(done.workflow.status, 'approved')
    assert.equal(done.workflow.approvedBy, 'Approver One')
    assert.deepEqual(done.approvalProgress, { count: 1, required: 1 })
    assert.equal((await guest(path + '/approve', decision, 200, 'POST', firstIdentity)).id, done.id)
    await staff(path + '/approval/revoke', { versionId: next.id, reason: 'Approved accidentally' }, 200)
    assert.equal((await view()).round.state, 'open')
    await guest(path + '/approve', { ...decision, idempotencyKey: makeId() }, 200, 'POST', secondIdentity)
    await staff(path + '/deployment', { versionId: next.id })
    await staff(path + '/approval/revoke', { versionId: next.id, reason: 'After publication' }, 409)
    await staff(path + '/change-requests', { versionId: next.id, body: 'New work after launch', idempotencyKey: makeId() }, 201)
    const published = await call(path)
    assert.equal(published.deployedVersionId, next.id)
    assert.equal(published.version.status, 'approved')
    assert.equal(published.changeRequests.length, 1)
    assert.ok(published.versions.some((version) => version.id === published.changeRequests[0].draftVersionId && version.status === 'draft'))
    assert.equal((await view()).changeRequests, undefined)

    const importedMarkup = '<!doctype html><title>Imported page</title><h1>Imported page</h1>'
    const imported = await transaction(() => insertImportedPage('Imported page', {
      id: 'import-' + makeId(), name: 'Imported page', url: 'https://landing.example.com/',
      html: importedMarkup, sourceHtml: importedMarkup, thumbnail: null,
    }))
    const importedPath = '/reviews/' + imported.id
    await staff('/projects/' + imported.id + '/approvers', { emails: [firstEmail], required: 1, revision: 0 }, 200, 'PATCH')
    const importedGrant = await staff('/projects/' + imported.id + '/share', {}, 201)
    const importedGuest = (suffix, options = {}) => call(importedPath + suffix, {
      token: importedGrant.token, cookie: guestCookie, ip: '203.0.113.38', ...options,
    })
    const importedReview = await importedGuest('')
    const importedVersion = importedReview.version.id
    assert.equal(importedReview.version.available, false)
    assert.equal(importedReview.version.legacy, true)
    assert.equal(importedReview.canApprove, true)
    assert.equal((await importedGuest('', { cookie: secondIdentity })).canApprove, true)
    assert.equal((await importedGuest('', { cookie: firstIdentity })).canSignoff, false)

    const importedDecision = { versionId: importedVersion, idempotencyKey: makeId() }
    await importedGuest('/approve', { method: 'POST', body: { idempotencyKey: importedDecision.idempotencyKey }, status: 400 })
    await importedGuest('/approve', { method: 'POST', body: { ...importedDecision, versionId: next.id }, status: 409 })
    const importedFeedback = await importedGuest('/comments', {
      method: 'POST', body: { versionId: importedVersion, body: 'Update the heading', requestsChange: true }, status: 201,
    })
    await importedGuest('/approve', { method: 'POST', body: importedDecision, status: 409 })
    await staff(importedPath + '/comments/' + importedFeedback.id, { status: 'resolved', versionId: importedVersion }, 200, 'PATCH')

    const approvedImport = await importedGuest('/approve', { method: 'POST', body: importedDecision })
    assert.equal(approvedImport.workflow.status, 'approved')
    assert.equal(approvedImport.round.state, 'approved')
    assert.equal(approvedImport.canApprove, false)
    assert.equal(approvedImport.canRevoke, true)
    assert.equal((await importedGuest('/approve', { method: 'POST', body: importedDecision })).id, approvedImport.id)
    const importAudit = await db.prepare("SELECT actor, version_id, round_id, after_json FROM audit_events WHERE page_id = ? AND action = 'approval.finalized'").all(imported.id)
    assert.equal(importAudit.length, 1)
    assert.equal(importAudit[0].version_id, importedVersion)
    assert.equal(importAudit[0].round_id, approvedImport.round.id)
    assert.equal(importAudit[0].actor, (await db.prepare('SELECT approver_actor FROM approval_decisions WHERE id = ?').get(approvedImport.id)).approver_actor)
    assert.deepEqual(JSON.parse(importAudit[0].after_json), { captured: false, optionalOpen: 0 })

    await staff(importedPath + '/deployment', { versionId: importedVersion }, 409)
    await importedGuest('/device-signoffs', {
      cookie: firstIdentity, method: 'POST', body: { versionId: importedVersion, width: 393, height: 852, idempotencyKey: makeId() }, status: 409,
    })
    await importedGuest('/approval/revoke', {
      cookie: firstIdentity, method: 'POST', body: { versionId: importedVersion, reason: 'Someone else’s approval' }, status: 403,
    })
    const reopenedImport = await importedGuest('/approval/revoke', {
      method: 'POST', body: { versionId: importedVersion, reason: 'Reopen the page for feedback.' },
    })
    assert.equal(reopenedImport.workflow.status, 'awaiting_review')
    assert.equal(reopenedImport.canApprove, true)
    assert.equal((await importedGuest('/approve', { method: 'POST', body: importedDecision })).workflow.status, 'awaiting_review')

    writeFileSync(stylesheet, 'body { background: url(https://outside.invalid/asset.png) }')
    await staff(path + '/versions', { name: 'Incomplete', previewId: 'fixture-page' }, 422)
    assert.equal((await call(path)).activeVersionId, next.id)
    assert.equal((await db.prepare("SELECT COUNT(*) total FROM audit_events WHERE action = 'version.capture_failed'").get()).total, 1)
    await assert.rejects(db.prepare("UPDATE audit_events SET action = 'tampered'").run(), /append-only/)
    await assert.rejects(db.prepare("UPDATE page_versions SET name = 'tampered'").run(), /immutable/)
    await assert.rejects(transaction(async () => {
      await recordAudit({ actor: 'test', role: 'owner', action: 'roll_back', targetId: project.id })
      throw new Error('rollback')
    }), /rollback/)
    assert.equal((await db.prepare("SELECT COUNT(*) total FROM audit_events WHERE action = 'roll_back'").get()).total, 0)
    assert.deepEqual(await db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    await new Promise((resolve) => server.close(resolve))
    const activated = await db.prepare('SELECT id FROM page_versions WHERE artifact_id IS NOT NULL AND activated_at IS NOT NULL').all()
    await Promise.allSettled(activated.map(({ id }) => captureVersionThumbnail(id)))
    await db.close()
    rmSync(root, { recursive: true, force: true })
  }
})
