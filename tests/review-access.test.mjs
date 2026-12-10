import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import express from 'express'

const withRepository = async (work) => {
  const storage = mkdtempSync(join(tmpdir(), 'rmc-access-test-'))
  delete process.env.TURSO_DATABASE_URL
  delete process.env.TURSO_AUTH_TOKEN
  delete process.env.VERCEL
  process.env.STORAGE_DIR = storage
  process.env.NODE_ENV = 'test'
  process.env.OWNER_EMAIL = 'owner@example.test'
  process.env.OWNER_PASSWORD_HASH = 'scrypt:' + '0'.repeat(32) + ':' + '0'.repeat(128)

  const { db } = await import('../server/database.ts')
  try {
    await work(db)
  } finally {
    await db.close()
    rmSync(storage, { recursive: true })
  }
}

test('review grants enforce page and portfolio scope, passwords, expiry, and rotation', async () => {
  await withRepository(async (db) => {
    const { api } = await import('../server/api.ts')
    const { hash, newToken, openSession } = await import('../server/auth.ts')
    const { ApiError } = await import('../server/http.ts')
    const {
      activeGrant, canUsePortfolioShare, requiredApprovals, reviewAccessRouter, shareGrant, verifiedApprover,
    } = await import('../server/review-access.ts')
    const { reviewerEmailHash } = await import('../server/google-identity.ts')
    const first = randomUUID()
    const second = randomUUID()
    const draft = randomUUID()
    const outside = randomUUID()
    const portfolio = randomUUID()
    const now = new Date().toISOString()
    await db.prepare('INSERT INTO portfolios(id, name, created_at) VALUES (?, ?, ?)').run(portfolio, 'Portfolio', now)
    await db.prepare('INSERT INTO previews (id, name) VALUES (?, ?)').run('fixture', 'Preview')
    const insertPage = db.prepare('INSERT INTO projects(id, name, preview_id, created_at, portfolio_id) VALUES (?,?,?,?,?)')
    for (const pageId of [first, second, draft, outside]) {
      await insertPage.run(pageId, 'Page', 'fixture', now, pageId === outside ? null : portfolio)
      if (pageId === draft) continue
      const version = randomUUID()
      await db.prepare(`
        INSERT INTO page_versions(id, page_id, number, name, author, created_at, activated_at) VALUES (?,?,1,?,?,?,?)
      `).run(version, pageId, 'Launch', 'Designer', now, now)
      await db.prepare(`
        INSERT INTO review_rounds(id, page_id, version_id, number, state) VALUES (?,?,?,1,'open')
      `).run(randomUUID(), pageId, version)
      await db.prepare('UPDATE projects SET active_version_id = ? WHERE id = ?').run(version, pageId)
    }

    const app = express()
    app.use(express.json(), reviewAccessRouter)
    app.use('/api', api)
    app.post('/test-session', async (req, res) => { await openSession(req, res); res.sendStatus(204) })
    app.get('/test/review/:id', async (req, res) => res.sendStatus(await shareGrant(req, req.params.id) ? 204 : 404))
    app.get('/test/portfolio/:id', async (req, res) => res.sendStatus(await canUsePortfolioShare(req, req.params.id) ? 204 : 404))
    app.use((error, _req, res, next) => {
      if (error instanceof ApiError) res.status(error.status).json({ error: error.message })
      else next(error)
    })
    const server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    const call = (path, { method = 'GET', token, cookie, body } = {}) => fetch(origin + path, {
      method,
      headers: {
        ...(token && { Authorization: 'Bearer ' + token }),
        ...(cookie && { Cookie: cookie }),
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
    })
    const sessionCookie = (response) => response.headers.get('set-cookie').split(';')[0]
    try {
      const owner = sessionCookie(await call('/test-session', { method: 'POST' }))
      const firstShare = '/projects/' + first + '/share'
      const firstReview = '/test/review/' + first
      const password = 'A long review password'
      assert.equal((await call(firstShare, { method: 'POST' })).status, 401)
      assert.equal((await call(firstShare, { method: 'POST', cookie: owner, body: { expiresInDays: 0 } })).status, 400)
      const create = await call(firstShare, { method: 'POST', cookie: owner, body: { password, expiresInDays: 2 } })
      assert.equal(create.status, 201)
      const { token, share } = await create.json()
      assert.equal(share.passwordProtected, true)
      assert.equal((await call(firstReview, { token })).status, 423)
      assert.equal((await call('/test/review/' + second, { token })).status, 404)
      const approvePath = '/api/reviews/' + first + '/approve'
      const approval = { versionId: (await db.prepare('SELECT active_version_id FROM projects WHERE id = ?').get(first)).active_version_id,
        idempotencyKey: randomUUID() }
      const approve = (token, cookie) => call(approvePath, { method: 'POST', token, cookie, body: approval })
      const lockedApproval = await approve(token)
      assert.equal(lockedApproval.status, 423)
      assert.equal(lockedApproval.headers.get('set-cookie'), null)
      const unlockPath = '/reviews/' + first + '/access'
      assert.equal((await call(unlockPath, { method: 'POST', token, body: { password: 'wrong' } })).status, 401)
      const unlock = await call(unlockPath, { method: 'POST', token, body: { password } })
      assert.equal(unlock.status, 204)
      const unlockCookie = sessionCookie(unlock)
      assert.equal((await call(firstReview, { token, cookie: unlockCookie })).status, 204)
      assert.equal((await call(firstReview, { token })).status, 423)
      assert.equal(await activeGrant(hash(token), first), true)
      assert.equal(await activeGrant(hash(token), second), false)
      const unlockedApproval = await approve(token, unlockCookie)
      assert.equal(unlockedApproval.status, 200)
      assert.equal((await unlockedApproval.json()).workflow.status, 'approved')
      assert.equal((await call('/api/reviews/' + first + '/approval/revoke', {
        method: 'POST', token, cookie: unlockCookie + '; ' + sessionCookie(unlockedApproval),
        body: { versionId: approval.versionId, reason: 'Continue reviewing the page' },
      })).status, 200)

      const { token: replacement } = await (await call(firstShare, { method: 'POST', cookie: owner })).json()
      assert.notEqual(replacement, token)
      assert.equal((await db.prepare('SELECT COUNT(*) AS total FROM review_grant_sessions').get()).total, 0)
      assert.equal((await call(firstReview, { token, cookie: unlockCookie })).status, 404)
      assert.equal((await approve(token, unlockCookie)).status, 404)
      assert.equal((await call(firstReview, { token: replacement })).status, 204)
      await db.prepare('UPDATE share_links SET expires_at = ? WHERE token_hash = ?').run(Date.now() - 1, hash(replacement))
      assert.equal((await call(firstReview, { token: replacement })).status, 404)
      assert.equal((await approve(replacement)).status, 404)

      const legacy = newToken()
      const outsideReview = '/test/review/' + outside
      await db.prepare('INSERT INTO share_links (token_hash, project_id, created_at) VALUES (?,?,?)').run(hash(legacy), outside, now)
      assert.equal((await call(outsideReview, { token: legacy })).status, 204)
      const portfolioShare = '/portfolios/' + portfolio + '/share'
      const { token: projectToken } = await (await call(portfolioShare, { method: 'POST', cookie: owner })).json()
      assert.equal((await call('/test/portfolio/' + portfolio, { token: projectToken })).status, 204)
      assert.equal((await call(firstReview, { token: projectToken })).status, 204)
      assert.equal((await call('/test/review/' + second, { token: projectToken })).status, 204)
      assert.equal((await call('/test/review/' + draft, { token: projectToken })).status, 404)
      assert.equal((await call(outsideReview, { token: projectToken })).status, 404)
      await db.prepare('UPDATE projects SET archived_at = ? WHERE id = ?').run(now, second)
      assert.equal((await call('/test/review/' + second, { token: projectToken })).status, 404)

      const email = 'client@example.test'
      const policyPath = '/projects/' + first + '/approvers'
      assert.equal(await requiredApprovals(first), 1)
      assert.equal((await call(policyPath, { token: projectToken })).status, 401)
      assert.equal((await call(policyPath, { method: 'PATCH', cookie: owner, body: { emails: [email], required: 2 } })).status, 400)
      assert.equal((await call(policyPath, { method: 'PATCH', cookie: owner, body: { emails: [email], required: 1, revision: 0 } })).status, 200)
      assert.equal((await call(policyPath, { method: 'PATCH', cookie: owner, body: { emails: [], required: 1, revision: 0 } })).status, 409)
      const verified = { subject_hash: hash('test subject'), display_name: 'Reviewer', email_hash: reviewerEmailHash(email) }
      assert.equal(await verifiedApprover(first, { subject_hash: verified.subject_hash, display_name: 'Reviewer' }), false)
      assert.equal(await verifiedApprover(first, verified), true)
      assert.equal(await verifiedApprover(outside, verified), false)
      const { id: round, version_id: version } = await db.prepare('SELECT id, version_id FROM review_rounds WHERE page_id = ?').get(first)
      const addVote = db.prepare(`
        INSERT INTO version_approvals (id,page_id,version_id,round_id,approver_key,approver_email_hash,author,created_at)
        VALUES (?,?,?,?,?,?,?,?)
      `)
      const vote = randomUUID()
      await addVote.run(vote, first, version, round, verified.subject_hash, verified.email_hash, verified.display_name, now)
      const voteById = db.prepare('SELECT revoked_at FROM version_approvals WHERE id = ?')
      assert.equal((await call(policyPath, { method: 'PATCH', cookie: owner, body: { emails: [email.toUpperCase()], required: 1, revision: 1 } })).status, 200)
      assert.equal((await voteById.get(vote)).revoked_at, null)
      assert.equal((await call(policyPath, { method: 'PATCH', cookie: owner, body: { emails: [], required: 1 } })).status, 200)
      assert.equal(await verifiedApprover(first, verified), false)
      assert.ok((await voteById.get(vote)).revoked_at)
      assert.equal((await call(policyPath, { method: 'PATCH', cookie: owner, body: { emails: [email], required: 1 } })).status, 200)
      const finalVote = randomUUID()
      const decision = randomUUID()
      await addVote.run(finalVote, first, version, round, verified.subject_hash, verified.email_hash, verified.display_name, now)
      await db.prepare('INSERT INTO approval_decisions (id,page_id,version_id,round_id,approved_at) VALUES (?,?,?,?,?)')
        .run(decision, first, version, round, now)
      assert.equal((await call(policyPath, { method: 'PATCH', cookie: owner, body: { emails: [], required: 1 } })).status, 200)
      assert.equal((await voteById.get(finalVote)).revoked_at, null)
      assert.equal((await db.prepare('SELECT revoked_at FROM approval_decisions WHERE id = ?').get(decision)).revoked_at, null)

      await db.prepare('UPDATE portfolios SET cancelled_at = ? WHERE id = ?').run(now, portfolio)
      assert.equal((await call('/test/portfolio/' + portfolio, { token: projectToken })).status, 404)
      assert.equal((await call(firstReview, { token: projectToken })).status, 404)
      const events = await db.prepare('SELECT after_json FROM audit_events').all()
      assert.ok(events.length >= 5)
      const audit = JSON.stringify(events)
      for (const privateValue of [password, token, replacement, projectToken, email]) assert.ok(!audit.includes(privateValue))
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })
})
