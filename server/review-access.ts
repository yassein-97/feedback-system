import { Router } from 'express'
import type { Request, RequestHandler } from 'express'
import { randomUUID } from 'node:crypto'
import { rateLimit } from 'express-rate-limit'
import { bearerHash, cookieOptions, cookieToken, encodePassword, hash, isOwner, matchesPassword, newToken } from './auth.ts'
import { recordAudit } from './audit.ts'
import { googleClientId, production } from './config.ts'
import { db, transaction } from './database.ts'
import { reviewerEmailHash } from './google-identity.ts'
import type { GoogleGuest } from './google-identity.ts'
import { ApiError } from './http.ts'
import { sharedRateLimits } from './rate-limit-store.ts'

const day = 24 * 60 * 60_000
const sessionAge = 12 * 60 * 60_000
const cookie = production ? '__Host-rmc_grants' : 'rmc_grants'
const unavailable = 'This review link is unavailable or has expired.'
const passwordRequired = 'Enter the review password to continue.'
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const validEmail = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/

type Grant = { token_hash: string; password_hash: string | null; expires_at: number | null }
type Scope = 'page' | 'portfolio'

const liveGrant = 'g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > ?)'
const pageGrants = `
  SELECT g.token_hash, g.password_hash, g.expires_at
  FROM share_links g JOIN projects p ON p.id = g.project_id
  JOIN portfolios f ON f.id = p.portfolio_id
  WHERE p.id = ? AND p.archived_at IS NULL AND p.deleted_at IS NULL AND f.cancelled_at IS NULL AND ${liveGrant}
`
const portfolioGrants = `
  SELECT g.token_hash, g.password_hash, g.expires_at
  FROM portfolio_share_links g JOIN portfolios f ON f.id = g.portfolio_id
  WHERE f.id = ? AND f.cancelled_at IS NULL AND ${liveGrant}
`
const pagedPortfolioGrants = `
  SELECT g.token_hash, g.password_hash, g.expires_at
  FROM portfolio_share_links g JOIN portfolios f ON f.id = g.portfolio_id
  JOIN projects p ON p.portfolio_id = f.id
  WHERE p.id = ? AND p.archived_at IS NULL AND p.deleted_at IS NULL AND f.cancelled_at IS NULL AND ${liveGrant}
    AND (p.active_version_id IS NOT NULL OR p.deployed_version_id IS NOT NULL)
`
const bundledPortfolioGrants = `
  SELECT g.token_hash, g.password_hash, g.expires_at
  FROM client_project_links g JOIN client_project_link_members m ON m.link_id = g.id
  JOIN portfolios f ON f.id = m.portfolio_id
  WHERE f.id = ? AND f.cancelled_at IS NULL AND ${liveGrant} AND g.token_hash = ?
`
const bundledPageGrants = `
  SELECT g.token_hash, g.password_hash, g.expires_at
  FROM client_project_links g JOIN client_project_link_members m ON m.link_id = g.id
  JOIN portfolios f ON f.id = m.portfolio_id JOIN projects p ON p.portfolio_id = f.id
  WHERE p.id = ? AND p.archived_at IS NULL AND p.deleted_at IS NULL AND f.cancelled_at IS NULL AND ${liveGrant} AND g.token_hash = ?
    AND (p.active_version_id IS NOT NULL OR p.deployed_version_id IS NOT NULL)
`

async function bundleForHash(tokenHash: string) {
  return await db.prepare(`SELECT g.id, g.token_hash, g.password_hash, g.expires_at FROM client_project_links g
    WHERE ${liveGrant} AND g.token_hash = ?`).get(Date.now(), tokenHash) as (Grant & { id: string }) | undefined
}

async function activeBundleProjects(id: string) {
  const rows = await db.prepare(`SELECT f.id FROM portfolios f JOIN client_project_link_members m ON m.portfolio_id = f.id
    WHERE m.link_id = ? AND f.cancelled_at IS NULL ORDER BY f.name COLLATE NOCASE, f.id`).all(id)
  return rows.map(({ id }) => id as string)
}

export async function clientProjectIds(req: Request) {
  const tokenHash = bearerHash(req)
  const bundle = tokenHash && await bundleForHash(tokenHash)
  if (!bundle || !await requireUnlocked(req, bundle)) throw new ApiError(404, unavailable)
  return activeBundleProjects(bundle.id)
}

async function grantForHash(grantHash: string, pageId: string) {
  const now = Date.now()
  return (await db.prepare(pageGrants + ' AND g.token_hash = ?').get(pageId, now, grantHash)
    ?? await db.prepare(pagedPortfolioGrants + ' AND g.token_hash = ?').get(pageId, now, grantHash)
    ?? await db.prepare(bundledPageGrants).get(pageId, now, grantHash)) as Grant | undefined
}

async function portfolioGrantForHash(grantHash: string, portfolioId: string) {
  const now = Date.now()
  return (await db.prepare(portfolioGrants + ' AND g.token_hash = ?').get(portfolioId, now, grantHash)
    ?? await db.prepare(bundledPortfolioGrants).get(portfolioId, now, grantHash)) as Grant | undefined
}

async function activeShareInfo(scope: Scope, id: string) {
  const grant = await db.prepare(scope === 'page' ? pageGrants : portfolioGrants).get(id, Date.now()) as Grant | undefined
  return grant ? {
    expiresAt: grant.expires_at === null ? null : new Date(grant.expires_at).toISOString(),
    passwordProtected: Boolean(grant.password_hash),
  } : null
}

export async function activePortfolioShare(portfolioId: string) {
  return Boolean(await activeShareInfo('portfolio', portfolioId))
}

export async function activeGrant(grantHash: string, pageId: string) {
  return Boolean(await grantForHash(grantHash, pageId))
}

export async function grantSessionHash(req: Request, grantHash: string) {
  const token = cookieToken(req, cookie)
  const tokenHash = token && hash(token)
  return tokenHash && await activeGrantSession(tokenHash, grantHash) ? tokenHash : null
}

export async function activeGrantSession(sessionHash: string, grantHash: string) {
  return Boolean(await db.prepare(`
    SELECT 1 FROM review_grant_sessions WHERE token_hash = ? AND grant_hash = ? AND expires_at > ?
  `).get(sessionHash, grantHash, Date.now()))
}

async function requireUnlocked(req: Request, grant?: Grant) {
  if (!grant) return null
  if (grant.password_hash && !await grantSessionHash(req, grant.token_hash)) throw new ApiError(423, passwordRequired)
  return grant.token_hash
}

export async function shareGrant(req: Request, pageId: string) {
  const tokenHash = bearerHash(req)
  return tokenHash && requireUnlocked(req, await grantForHash(tokenHash, pageId))
}

export async function canUsePortfolioShare(req: Request, portfolioId: string) {
  const tokenHash = bearerHash(req)
  return Boolean(tokenHash && await requireUnlocked(req, await portfolioGrantForHash(tokenHash, portfolioId)))
}

export async function verifiedApprover(pageId: string, google?: GoogleGuest) {
  return Boolean(google?.email_hash && await db.prepare(`
    SELECT 1 FROM page_approvers
    WHERE project_id = ? AND email_hash = ?
  `).get(pageId, google.email_hash))
}

export async function requiredApprovals(pageId: string) {
  const policy = await db.prepare('SELECT required FROM page_approval_policy WHERE project_id = ?').get(pageId)
  return Number(policy?.required ?? 1)
}

const revocationTargets = {
  page: { table: 'share_links', filter: 'project_id = ?' },
  portfolio: { table: 'portfolio_share_links', filter: 'portfolio_id = ?' },
  portfolioPages: { table: 'share_links', filter: 'project_id IN (SELECT id FROM projects WHERE portfolio_id = ?)' },
} as const

async function revokeShares(scope: keyof typeof revocationTargets, id: string, now: string) {
  const { table, filter } = revocationTargets[scope]
  await db.prepare(`
    DELETE FROM review_grant_sessions WHERE grant_hash IN (
      SELECT token_hash FROM ${table} WHERE ${filter} AND revoked_at IS NULL
    )
  `).run(id)
  await db.prepare(`UPDATE ${table} SET revoked_at = ? WHERE ${filter} AND revoked_at IS NULL`).run(now, id)
}

export function revokePageShares(pageId: string, now = new Date().toISOString()) {
  return revokeShares('page', pageId, now)
}

export function revokePortfolioShares(portfolioId: string, now = new Date().toISOString()) {
  return revokeShares('portfolio', portfolioId, now)
}

export function revokePortfolioPageShares(portfolioId: string, now = new Date().toISOString()) {
  return revokeShares('portfolioPages', portfolioId, now)
}

function recordGrantAudit(scope: Scope, id: string, action: string, after?: {
  expiresAt: string; passwordProtected: boolean
}) {
  return recordAudit({ actor: 'workspace-owner', role: 'owner', action,
    ...(scope === 'page' ? { pageId: id } : { portfolioId: id }), targetId: id, after })
}

function scopeId(value: unknown) {
  if (typeof value !== 'string' || !uuid.test(value)) throw new ApiError(404, 'Review not found.')
  return value
}

async function requireScope(scope: Scope, id: string) {
  const row = scope === 'page'
    ? await db.prepare(`
      SELECT 1 FROM projects p JOIN portfolios f ON f.id = p.portfolio_id
      WHERE p.id = ? AND p.archived_at IS NULL AND p.deleted_at IS NULL AND f.cancelled_at IS NULL
    `).get(id)
    : await db.prepare('SELECT 1 FROM portfolios WHERE id = ? AND cancelled_at IS NULL').get(id)
  if (!row) throw new ApiError(404, 'Review not found.')
}

const requireOwner: RequestHandler = async (req, _res, next) => {
  if (req.get('Authorization') !== undefined || !await isOwner(req)) throw new ApiError(401, 'Sign in to continue.')
  next()
}

const passwordLimit = rateLimit({
  store: sharedRateLimits('review-password'),
  windowMs: 15 * 60_000,
  limit: 8,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many attempts. Try again in a few minutes.' },
})

export const reviewAccessRouter = Router()

async function linkOptions(req: Request) {
  const expiresInDays = req.body?.expiresInDays ?? 30
  const password = req.body?.password ?? ''
  if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365) {
    throw new ApiError(400, 'Choose a link lifetime between 1 and 365 days.')
  }
  if (typeof password !== 'string' || (password && (password.length < 12 || password.length > 128 || !password.trim()))) {
    throw new ApiError(400, 'Choose a review password between 12 and 128 characters.')
  }
  const passwordHash = password ? await encodePassword(password) : null
  if (!await isOwner(req)) throw new ApiError(401, 'Sign in to continue.')
  return { passwordHash, expiresAt: Date.now() + expiresInDays * day }
}

async function unlock(req: Request, res: Parameters<RequestHandler>[1], grant: Grant, allowed: () => Promise<boolean>) {
  if (!grant.password_hash) { res.sendStatus(204); return }
  const password = req.body?.password
  if (typeof password !== 'string' || !password.length || password.length > 128
    || !await matchesPassword(password, grant.password_hash)) throw new ApiError(401, 'The review password is incorrect.')
  const token = cookieToken(req, cookie) ?? newToken()
  const expiresAt = Math.min(Date.now() + sessionAge, grant.expires_at ?? Infinity)
  await transaction(async () => {
    if (!await allowed()) throw new ApiError(404, unavailable)
    await db.prepare('DELETE FROM review_grant_sessions WHERE expires_at <= ?').run(Date.now())
    await db.prepare(`INSERT INTO review_grant_sessions (token_hash, grant_hash, expires_at) VALUES (?, ?, ?)
      ON CONFLICT(token_hash, grant_hash) DO UPDATE SET expires_at = excluded.expires_at`).run(hash(token), grant.token_hash, expiresAt)
  })
  res.cookie(cookie, token, { ...cookieOptions, maxAge: sessionAge })
  res.sendStatus(204)
}

reviewAccessRouter.get('/client-projects/shares', requireOwner, async (_req, res) => {
  const rows = await db.prepare(`SELECT g.id, g.expires_at, g.password_hash IS NOT NULL AS protected
    FROM client_project_links g WHERE ${liveGrant} ORDER BY g.created_at DESC, g.id`).all(Date.now())
  const shares = await Promise.all(rows.map(async ({ id, expires_at, protected: passwordProtected }) => ({
    id, portfolioIds: await activeBundleProjects(id as string), expiresAt: new Date(Number(expires_at)).toISOString(),
    passwordProtected: Boolean(passwordProtected),
  })))
  res.json({ shares })
})

reviewAccessRouter.post('/client-projects/share', requireOwner, async (req, res) => {
  const ids: unknown = req.body?.portfolioIds
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > 200 || !ids.every((id) => typeof id === 'string' && uuid.test(id))) {
    throw new ApiError(400, 'Select at least two valid projects.')
  }
  const selected = [...new Set<string>(ids)]
  if (selected.length !== ids.length) throw new ApiError(400, 'Select each project once.')
  const { passwordHash, expiresAt } = await linkOptions(req)
  const id = randomUUID()
  const token = newToken()
  const share = { expiresAt: new Date(expiresAt).toISOString(), passwordProtected: Boolean(passwordHash) }
  const portfolioIds = JSON.stringify(selected)
  await transaction(async () => {
    const active = await db.prepare(`SELECT COUNT(*) AS total FROM portfolios
      WHERE cancelled_at IS NULL AND id IN (SELECT value FROM json_each(?))`).get(portfolioIds)
    if (Number(active?.total) !== selected.length) throw new ApiError(404, 'Review not found.')
    await db.prepare('INSERT INTO client_project_links (id,token_hash,created_at,expires_at,password_hash) VALUES (?,?,?,?,?)')
      .run(id, hash(token), new Date().toISOString(), expiresAt, passwordHash)
    await db.prepare('INSERT INTO client_project_link_members SELECT ?, value FROM json_each(?)').run(id, portfolioIds)
    await recordAudit({ actor: 'workspace-owner', role: 'owner', action: 'client_projects.share_created', targetId: id,
      after: { ...share, projectCount: selected.length } })
  })
  res.status(201).json({ id, token, share })
})

reviewAccessRouter.delete('/client-projects/shares/:id', requireOwner, async (req, res) => {
  const id = scopeId(req.params.id)
  await transaction(async () => {
    const row = await db.prepare('UPDATE client_project_links SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL RETURNING token_hash')
      .get(new Date().toISOString(), id)
    if (!row) return
    await db.prepare('DELETE FROM review_grant_sessions WHERE grant_hash = ?').run(row.token_hash)
    await recordAudit({ actor: 'workspace-owner', role: 'owner', action: 'client_projects.share_revoked', targetId: id })
  })
  res.sendStatus(204)
})

reviewAccessRouter.post('/client-projects/access', passwordLimit, async (req, res) => {
  const tokenHash = bearerHash(req)
  const grant = tokenHash && await bundleForHash(tokenHash)
  if (!grant) throw new ApiError(404, unavailable)
  await unlock(req, res, grant, async () => Boolean(await bundleForHash(grant.token_hash)))
})

for (const scope of ['page', 'portfolio'] as const) {
  const ownerPath = scope === 'page' ? '/projects/:id/share' : '/portfolios/:id/share'
  const accessPath = scope === 'page' ? '/reviews/:id/access' : '/portfolios/:id/access'

  reviewAccessRouter.get(ownerPath, requireOwner, async (req, res) => {
    const id = scopeId(req.params.id)
    await requireScope(scope, id)
    res.json({ share: await activeShareInfo(scope, id) })
  })

  reviewAccessRouter.post(ownerPath, requireOwner, async (req, res) => {
    const id = scopeId(req.params.id)
    await requireScope(scope, id)
    const { passwordHash, expiresAt } = await linkOptions(req)
    const token = newToken()
    await transaction(async () => {
      await requireScope(scope, id)
      const createdAt = new Date().toISOString()
      const replacement = Boolean(await activeShareInfo(scope, id))
      await revokeShares(scope, id, createdAt)
      const table = scope === 'page' ? 'share_links' : 'portfolio_share_links'
      const column = scope === 'page' ? 'project_id' : 'portfolio_id'
      await db.prepare(`
        INSERT INTO ${table} (token_hash, ${column}, created_at, expires_at, password_hash) VALUES (?, ?, ?, ?, ?)
      `).run(hash(token), id, createdAt, expiresAt, passwordHash)
      await recordGrantAudit(scope, id, replacement ? 'share.regenerated' : 'share.created',
        { expiresAt: new Date(expiresAt).toISOString(), passwordProtected: Boolean(passwordHash) })
    })
    res.status(201).json({ token, share: await activeShareInfo(scope, id) })
  })

  reviewAccessRouter.delete(ownerPath, requireOwner, async (req, res) => {
    const id = scopeId(req.params.id)
    await transaction(async () => {
      await requireScope(scope, id)
      const previous = await activeShareInfo(scope, id)
      await revokeShares(scope, id, new Date().toISOString())
      if (previous) await recordGrantAudit(scope, id, 'share.revoked')
    })
    res.sendStatus(204)
  })

  reviewAccessRouter.post(accessPath, passwordLimit, async (req, res) => {
    const id = scopeId(req.params.id)
    const tokenHash = bearerHash(req)
    const lookup = scope === 'page' ? grantForHash : portfolioGrantForHash
    const grant = tokenHash && await lookup(tokenHash, id)
    if (!grant) throw new ApiError(404, unavailable)
    await unlock(req, res, grant, async () => Boolean(await lookup(grant.token_hash, id)))
  })
}

async function approvalPolicy(pageId: string) {
  const policy = await db.prepare('SELECT required, revision FROM page_approval_policy WHERE project_id = ?').get(pageId)
  const approvers = await db.prepare('SELECT email FROM page_approvers WHERE project_id = ? ORDER BY email').all(pageId)
  return {
    required: Number(policy?.required ?? 1),
    revision: Number(policy?.revision ?? 0),
    emails: approvers.map(({ email }) => String(email)),
    identityAvailable: Boolean(googleClientId),
  }
}

reviewAccessRouter.get('/projects/:id/approvers', requireOwner, async (req, res) => {
  const id = scopeId(req.params.id)
  await requireScope('page', id)
  res.json(await approvalPolicy(id))
})

reviewAccessRouter.patch('/projects/:id/approvers', requireOwner, async (req, res) => {
  const id = scopeId(req.params.id)
  const { emails, required, revision } = req.body ?? {}
  if (!Array.isArray(emails) || emails.length > 20
    || !emails.every((email) => typeof email === 'string' && email.trim().length <= 254 && validEmail.test(email.trim()))) {
    throw new ApiError(400, 'Provide up to 20 valid approver email addresses.')
  }
  const normalized = [...new Set<string>(emails.map((email) => email.trim().toLowerCase()))].sort()
  if (!Number.isInteger(required) || required < 1 || required > Math.max(1, normalized.length)) {
    throw new ApiError(400, 'The required approval count must be between 1 and the number of designated approvers.')
  }
  if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 0)) {
    throw new ApiError(400, 'The approval policy revision is invalid.')
  }
  await transaction(async () => {
    await requireScope('page', id)
    const previous = await approvalPolicy(id)
    if (revision !== undefined && previous.revision !== revision) {
      throw new ApiError(409, 'Someone updated this approval policy. Reopen sharing and try again.')
    }
    if (previous.required === required && JSON.stringify(previous.emails) === JSON.stringify(normalized)) return
    await db.prepare('DELETE FROM page_approvers WHERE project_id = ?').run(id)
    const next = normalized.map((email) => [reviewerEmailHash(email), email])
    await db.prepare(`INSERT INTO page_approvers (project_id, email_hash, email)
      SELECT ?, value ->> 0, value ->> 1 FROM json_each(?)`).run(id, JSON.stringify(next))
    await db.prepare(`
      INSERT INTO page_approval_policy (project_id, required, revision) VALUES (?, ?, ?)
      ON CONFLICT(project_id) DO UPDATE SET required = excluded.required, revision = excluded.revision
    `).run(id, required, previous.revision + 1)
    const invalidated = await db.prepare(`
      UPDATE version_approvals AS vote SET revoked_at = ?
      WHERE vote.page_id = ? AND vote.revoked_at IS NULL
        AND vote.version_id = (SELECT active_version_id FROM projects WHERE id = vote.page_id)
        AND NOT EXISTS (SELECT 1 FROM approval_decisions WHERE version_id = vote.version_id AND revoked_at IS NULL)
    `).run(new Date().toISOString(), id)
    await recordAudit({ actor: 'workspace-owner', role: 'owner', action: 'approval.policy_updated', pageId: id, targetId: id,
      before: { approverCount: previous.emails.length, required: previous.required, revision: previous.revision },
      after: { approverCount: normalized.length, required, revision: previous.revision + 1, invalidatedVotes: Number(invalidated.changes) } })
  })
  res.json(await approvalPolicy(id))
})
