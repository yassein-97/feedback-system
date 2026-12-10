import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import express from 'express'
import { performance } from '../server/reporting-metrics.ts'
import { previewFixtureImage } from './fixtures/registered-preview.mjs'

test('performance samples skip missing review dates and use the first valid final decision', () => {
  const day = (number) => `2026-06-0${number}T00:00:00.000Z`
  const metric = performance([
    { approved: true, rounds: [{ number: 1, sentAt: day(1), submittedAt: day(2) }, { number: 2, sentAt: day(3), submittedAt: null }],
      approvals: [{ number: 2, approvedAt: day(4) }, { number: 3, approvedAt: day(6) }] },
    { approved: true, rounds: [{ number: 1, sentAt: null, submittedAt: null }], approvals: [{ number: 1, approvedAt: day(4) }] },
    { approved: true, rounds: [], approvals: [] },
    { approved: false, rounds: [{ number: 1, sentAt: day(1), submittedAt: null }], approvals: [{ number: 1, approvedAt: day(2) }] },
  ], (at) => at >= day(3) && at < day(6))
  assert.deepEqual(metric, {
    approvalHours: { value: 72, sampleSize: 1 }, revisionHours: { value: 24, sampleSize: 1 },
    revisionRounds: { value: 0.5, sampleSize: 2 }, firstRoundRate: { value: 0.5, sampleSize: 2 },
  })
  assert.deepEqual(performance([], () => true).firstRoundRate, { value: null, sampleSize: 0 })
})

test('portfolio requests and staff reports enforce scope, partial approval, archive, deletion, and cancellation', async () => {
  const storage = mkdtempSync(join(tmpdir(), 'rmc-portfolio-test-'))
  delete process.env.VERCEL
  delete process.env.TURSO_DATABASE_URL
  delete process.env.TURSO_AUTH_TOKEN
  process.env.STORAGE_DIR = storage
  process.env.NODE_ENV = 'test'
  process.env.OWNER_EMAIL = 'owner@example.test'
  process.env.OWNER_PASSWORD_HASH = 'scrypt:' + '0'.repeat(32) + ':' + '0'.repeat(128)
  const { db, createProject, registerPreviews } = await import('../server/database.ts')
  const { openSession } = await import('../server/auth.ts')
  const { ApiError } = await import('../server/http.ts')
  const { correlateRequest } = await import('../server/audit.ts')
  const { portfolioRouter } = await import('../server/portfolio.ts')
  const { reportingRouter } = await import('../server/reporting.ts')
  const { reviewAccessRouter, shareGrant } = await import('../server/review-access.ts')

  const app = express()
  app.use(express.json(), correlateRequest, reviewAccessRouter, portfolioRouter, reportingRouter)
  app.post('/test-session', async (req, res) => {
    await openSession(req, res)
    res.sendStatus(204)
  })
  app.get('/test-page/:id', async (req, res) => res.sendStatus(await shareGrant(req, req.params.id) ? 204 : 404))
  app.use((error, _req, res, next) => {
    if (error instanceof ApiError) res.status(error.status).json({ error: error.message })
    else next(error)
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const call = (path, { token, cookie, method = 'GET', body } = {}) => fetch(base + path, {
    method, headers: { ...(token && { Authorization: 'Bearer ' + token }), ...(cookie && { Cookie: cookie }),
      ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body),
  })

  try {
    const cookie = (await call('/test-session', { method: 'POST' })).headers.get('set-cookie').split(';')[0]
    await registerPreviews([{ id: 'fixture-page', name: 'Registered preview fixture', path: '/previews/fixture-page/' }])
    await db.prepare('UPDATE previews SET thumbnail = ? WHERE id = ?').run(readFileSync(previewFixtureImage), 'fixture-page')
    const first = await createProject('=Summer', 'fixture-page')
    const second = await createProject('Mobile landing page', 'fixture-page', first.portfolioId)
    const draft = await createProject('Unpublished draft', 'fixture-page', first.portfolioId)
    const other = await createProject('Unrelated page', 'fixture-page')
    assert.equal(first.portfolioId, first.id)
    const appDate = '2026-06-01T00:00:00.000Z'
    const finishedAt = '2026-06-04T00:00:00.000Z'
    for (const page of [first, second, other]) {
      const version = randomUUID()
      const round = randomUUID()
      await db.prepare(`INSERT INTO page_versions(id, page_id, number, name, author, created_at, activated_at)
        VALUES (?, ?, 1, 'Launch', 'Designer', ?, ?)`).run(version, page.id, appDate, appDate)
      await db.prepare('UPDATE projects SET active_version_id = ? WHERE id = ?').run(version, page.id)
      await db.prepare(`INSERT INTO review_rounds(id, page_id, version_id, number, state, sent_at, due_at)
        VALUES (?, ?, ?, 1, ?, ?, ?)`).run(round, page.id, version, page === first ? 'approved' : 'open',
        appDate, page === second ? '2020-05-01T00:00:00.000Z' : null)
      if (page === first) {
        await db.prepare(`UPDATE projects SET review_status = 'approved', approved_at = ?, approved_by = 'Client' WHERE id = ?`).run(finishedAt, page.id)
        await db.prepare('INSERT INTO approval_decisions (id,page_id,version_id,round_id,approved_at) VALUES (?, ?, ?, ?, ?)')
          .run(randomUUID(), page.id, version, round, finishedAt)
      }
    }

    const portfolioPath = '/portfolios/' + first.portfolioId
    const pagePath = '/projects/' + second.id
    const portal = portfolioPath + '/review'
    const portfolioGrant = await call(portfolioPath + '/share', { method: 'POST', cookie })
    const { token } = await portfolioGrant.json()
    const direct = (await (await call(pagePath + '/share', { method: 'POST', cookie })).json()).token
    const response = await call(portal, { token })
    assert.equal(response.status, 200)
    const review = await response.json()
    assert.equal(review.approvedPages, 1)
    assert.equal(review.deployedPages, 0)
    assert.deepEqual(new Set(review.pages.map((page) => page.id)), new Set([first.id, second.id]))
    assert.equal(review.pages.find((page) => page.id === second.id).reviewStatus, 'awaiting_review')
    assert.equal((await call(portal + '/' + other.id + '/thumbnail', { token })).status, 404)
    assert.equal((await call(portal + '/' + draft.id + '/thumbnail', { token })).status, 404)
    const thumbnail = await call(portal + '/' + first.id + '/thumbnail', { token })
    assert.equal(thumbnail.status, 200)
    assert.equal(thumbnail.headers.get('content-type'), 'image/jpeg')
    assert.match(thumbnail.headers.get('content-disposition'), /^attachment/)

    const reportsPath = '/reports/reviews?project=' + first.portfolioId
    assert.equal((await call(reportsPath, { token, cookie })).status, 403)
    const report = await (await call(reportsPath, { cookie })).json()
    assert.equal(report.counts.approved, 1)
    assert.equal(report.counts.approved_not_deployed, 1)
    assert.equal(report.counts.overdue, 1)
    assert.equal(report.counts.draft, 1)
    assert.deepEqual(report.metrics.approvalHours, { value: 72, sampleSize: 1 })
    assert.deepEqual(report.metrics.firstRoundRate, { value: 1, sampleSize: 1 })
    const period = await (await call(reportsPath + '&from=2026-06-04&to=2026-06-04', { cookie })).json()
    assert.equal(period.counts.approved, 0)
    assert.equal(period.metrics.approvalHours.sampleSize, 1)
    assert.equal((await call(reportsPath + '&from=2026-02-31', { cookie })).status, 400)
    const csv = await (await call('/reports/reviews/export?project=' + first.portfolioId, { cookie })).text()
    assert.ok(csv.includes(`"'=Summer"`))
    assert.ok(!csv.includes(other.name))

    const duplicateResponse = await call(pagePath + '/duplicate', { method: 'POST', cookie, body: { name: 'Draft copy' } })
    assert.equal(duplicateResponse.status, 201)
    const copy = (await duplicateResponse.json()).project
    assert.equal(copy.portfolioId, first.portfolioId)
    assert.equal(copy.activeVersionId, null)
    assert.equal(copy.activeShare, false)
    const archive = await call(pagePath + '/archive', { method: 'PATCH', cookie, body: { archived: true, reason: 'Retired' } })
    assert.equal(archive.status, 200)
    assert.equal((await call('/test-page/' + second.id, { token: direct })).status, 404)
    assert.equal((await call('/test-page/' + second.id, { token })).status, 404)
    const archived = await (await call(reportsPath, { cookie })).json()
    assert.equal(archived.counts.overdue, 0)
    const restore = await call(pagePath + '/archive', { method: 'PATCH', cookie, body: { archived: false, reason: 'Scope restored' } })
    assert.equal(restore.status, 200)
    assert.equal((await call('/test-page/' + second.id, { token })).status, 204)
    assert.equal((await call('/test-page/' + second.id, { token: direct })).status, 404)
    const newDirect = (await (await call(pagePath + '/share', { method: 'POST', cookie })).json()).token
    const deletePath = pagePath + '/page'
    assert.equal((await call(deletePath, { method: 'DELETE', token: newDirect })).status, 403)
    assert.equal((await call('/test-page/' + second.id, { token: newDirect })).status, 204)
    assert.equal((await call(deletePath, { method: 'DELETE', cookie })).status, 204)
    assert.equal((await call(deletePath, { method: 'DELETE', cookie })).status, 204)
    assert.equal((await call('/test-page/' + second.id, { token: newDirect })).status, 404)
    assert.equal((await call('/test-page/' + second.id, { token })).status, 404)
    assert.equal((await call(portal + '/' + second.id + '/thumbnail', { token })).status, 404)
    assert.equal((await call(pagePath + '/archive', { method: 'PATCH', cookie, body: { archived: false, reason: 'Restore deleted page' } })).status, 404)
    assert.deepEqual((await (await call(portal, { token })).json()).pages.map(({ id }) => id), [first.id])
    assert.equal((await (await call(reportsPath, { cookie })).json()).counts.overdue, 0)
    assert.equal((await db.prepare('SELECT COUNT(*) AS total FROM review_rounds WHERE page_id = ?').get(second.id)).total, 1)
    assert.equal((await call(portfolioPath + '/cancel', { method: 'POST', cookie, body: { reason: 'Campaign cancelled' } })).status, 200)
    assert.equal((await call(portal, { token })).status, 404)
    assert.equal((await call('/test-page/' + first.id, { token })).status, 404)
    assert.equal((await (await call(reportsPath, { cookie })).json()).counts.active, 0)
    assert.equal((await call('/reports/audit?actor=link', { token })).status, 403)
    const audit = await (await call('/reports/audit?page=' + second.id + '&action=page_archived', { cookie })).json()
    assert.equal(audit.items.length, 1)
    assert.equal(audit.items[0].pageId, second.id)
    assert.ok(audit.items[0].correlationId)
    const deletionAudit = await (await call('/reports/audit?page=' + second.id + '&action=page_deleted', { cookie })).json()
    assert.equal(deletionAudit.items.length, 1)
    assert.equal(deletionAudit.items[0].pageId, second.id)
    const auditExport = await (await call('/reports/audit/export?action=project_cancelled', { cookie })).text()
    assert.ok(auditExport.includes('Campaign cancelled'))
    assert.ok(!auditExport.includes(token))
    assert.ok(!auditExport.includes(direct))
    assert.equal((await db.prepare('SELECT COUNT(*) AS total FROM approval_decisions').get()).total, 1)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    await db.close()
    rmSync(storage, { recursive: true })
  }
})
