import { Router } from 'express'
import type { RequestHandler } from 'express'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { recordAudit } from './audit.ts'
import { isOwner } from './auth.ts'
import { ownerName, previewsDir } from './config.ts'
import { createProject, db, findProject, insertImportedPage, transaction } from './database.ts'
import type { ImportedPreview } from './database.ts'
import { ApiError } from './http.ts'
import { activePortfolioShare, canUsePortfolioShare, clientProjectIds, revokePageShares, revokePortfolioPageShares, revokePortfolioShares } from './review-access.ts'
import { ensureProjectThumbnail } from './thumbnails.ts'
import type { Portfolio, PortfolioPage, PortfolioReview, ProjectType } from '../shared/portfolio.ts'

type PortfolioRow = { id: string; name: string; client_name: string | null; created_at: string; cancelled_at: string | null; project_type: ProjectType }

const ownerOnly: RequestHandler = async (req, _res, next) => {
  if (req.get('Authorization') !== undefined || !await isOwner(req)) throw new ApiError(403, 'Only staff can manage projects.')
  next()
}

function idField(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(value)) {
    throw new ApiError(404, 'Resource not found.')
  }
  return value
}

function textField(value: unknown, label: string, max = 100) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new ApiError(400, `${label} must be between 1 and ${max} characters.`)
  }
  return value.trim()
}

async function findPortfolio(id: string) {
  return await db.prepare('SELECT * FROM portfolios WHERE id = ?').get(id) as PortfolioRow | undefined
}

export async function requireActivePortfolio(id: string) {
  const row = await findPortfolio(id)
  if (!row) throw new ApiError(404, 'Project not found.')
  if (row.cancelled_at) throw new ApiError(409, 'This project has been cancelled.')
  return row
}

async function portfolioFrom(row: PortfolioRow): Promise<Portfolio> {
  return { id: row.id, name: row.name, clientName: row.client_name, createdAt: row.created_at,
    cancelledAt: row.cancelled_at, activeShare: !row.cancelled_at && await activePortfolioShare(row.id), type: row.project_type }
}

export async function findCreatedPortfolio(key: string | undefined, fingerprint: string) {
  if (!key) return
  const row = await db.prepare('SELECT fingerprint, portfolio_id, page_ids FROM portfolio_creation_requests WHERE request_key = ?').get(key)
  if (!row) return
  if (row.fingerprint !== fingerprint) throw new ApiError(409, 'This project request was already used with different details.')
  const portfolio = await portfolioFrom((await findPortfolio(row.portfolio_id as string))!)
  const projects = await Promise.all((JSON.parse(row.page_ids as string) as string[]).map(findProject))
  return { portfolio, projects: projects.filter((page) => page !== undefined) }
}

export function createImportedPortfolio(name: string, type: ProjectType, pages: ImportedPreview[], key: string | undefined, fingerprint: string) {
  return transaction(async () => {
    const previous = await findCreatedPortfolio(key, fingerprint)
    if (previous) return { ...previous, created: false }
    const id = randomUUID()
    await db.prepare('INSERT INTO portfolios (id, name, created_at, project_type) VALUES (?, ?, ?, ?)')
      .run(id, name, new Date().toISOString(), type)
    const usedNames = new Set<string>()
    const projects = []
    for (const [index, page] of pages.entries()) {
      let pageName = type === 'single' ? name : page.name
      if (usedNames.has(pageName.toLowerCase())) pageName = `${pageName.slice(0, 92)} (${index + 1})`
      usedNames.add(pageName.toLowerCase())
      projects.push(await insertImportedPage(pageName, page, id))
    }
    if (key) await db.prepare('INSERT INTO portfolio_creation_requests VALUES (?, ?, ?, ?)')
      .run(key, fingerprint, id, JSON.stringify(projects.map(({ id }) => id)))
    await recordAudit({ actor: 'workspace-owner', role: 'owner', portfolioId: id, action: 'project.created', targetId: id,
      after: { type, pageCount: projects.length } })
    return { portfolio: await portfolioFrom((await findPortfolio(id))!), projects, created: true }
  })
}

export async function listPortfolios() {
  const rows = await db.prepare('SELECT * FROM portfolios ORDER BY name COLLATE NOCASE, id').all() as PortfolioRow[]
  return Promise.all(rows.map(portfolioFrom))
}

async function requirePage(id: string) {
  const page = await findProject(id)
  if (!page) throw new ApiError(404, 'Landing page not found.')
  await requireActivePortfolio(page.portfolioId)
  return page
}

export function setPageArchived(id: string, archived: boolean, reason: string) {
  return transaction(async () => {
    const page = await requirePage(id)
    if (Boolean(page.archivedAt) === archived) return page
    const now = new Date().toISOString()
    await db.prepare('UPDATE projects SET archived_at = ? WHERE id = ?').run(archived ? now : null, id)
    if (archived) await revokePageShares(id, now)
    await recordAudit({ actor: ownerName, role: 'owner', portfolioId: page.portfolioId, pageId: id,
      action: archived ? 'page_archived' : 'page_restored', targetId: id,
      before: { archivedAt: page.archivedAt }, after: { archivedAt: archived ? now : null, reason } })
    return (await findProject(id))!
  })
}

function deletePage(id: string) {
  return transaction(async () => {
    // Retain the review and its immutable history while removing all page access.
    const page = await db.prepare('SELECT portfolio_id, deleted_at FROM projects WHERE id = ?').get(id)
    if (!page) throw new ApiError(404, 'Landing page not found.')
    if (page.deleted_at) return
    const portfolioId = page.portfolio_id as string
    await requireActivePortfolio(portfolioId)
    const deletedAt = new Date().toISOString()
    await db.prepare('UPDATE projects SET deleted_at = ? WHERE id = ?').run(deletedAt, id)
    await revokePageShares(id, deletedAt)
    await db.prepare('DELETE FROM preview_sessions WHERE page_id = ?').run(id)
    await recordAudit({ actor: ownerName, role: 'owner', portfolioId, pageId: id,
      action: 'page_deleted', targetId: id, before: { deletedAt: null }, after: { deletedAt } })
  })
}

export function cancelPortfolio(id: string, reason: string) {
  return transaction(async () => {
    const portfolio = await findPortfolio(id)
    if (!portfolio) throw new ApiError(404, 'Project not found.')
    if (portfolio.cancelled_at) return portfolioFrom(portfolio)
    const at = new Date().toISOString()
    await db.prepare('UPDATE portfolios SET cancelled_at = ? WHERE id = ?').run(at, id)
    await revokePortfolioShares(id, at)
    await revokePortfolioPageShares(id, at)
    await recordAudit({ actor: ownerName, role: 'owner', portfolioId: id, action: 'project_cancelled', targetId: id,
      before: { cancelledAt: null }, after: { cancelledAt: at, reason } })
    return portfolioFrom({ ...portfolio, cancelled_at: at })
  })
}

function duplicatePage(id: string, name: string) {
  return transaction(async () => {
    const source = await requirePage(id)
    const page = await createProject(name, source.preview.id, source.portfolioId)
    await recordAudit({ actor: ownerName, role: 'owner', portfolioId: source.portfolioId, pageId: page.id,
      action: 'page_duplicated', targetId: page.id, after: { sourcePageId: id } })
    return page
  })
}

export async function portfolioReview(id: string): Promise<PortfolioReview> {
  const portfolio = await requireActivePortfolio(id)
  const rows = await db.prepare(`
    SELECT p.id, p.name, p.created_at AS createdAt, p.review_status AS reviewStatus,
      v.number AS versionNumber, v.name AS versionName, pv.source_url AS sourceUrl,
      p.deployed_version_id IS NOT NULL AS deployed,
      (pv.thumbnail IS NOT NULL OR (pv.source_url IS NOT NULL AND pv.snapshot_html IS NOT NULL)
        OR pv.id = 'demo' OR v.artifact_id IS NOT NULL) AS hasThumbnail,
      (SELECT COUNT(*) FROM comments c WHERE c.project_id = p.id AND c.deleted_at IS NULL
        AND (c.version_id = v.id OR EXISTS (
          SELECT 1 FROM version_feedback vf WHERE vf.version_id = v.id AND vf.comment_id = c.id
        ))) AS commentCount,
      (SELECT COUNT(*) FROM comments c WHERE c.project_id = p.id AND c.deleted_at IS NULL
        AND ((c.version_id = v.id AND c.status = 'open') OR EXISTS (
          SELECT 1 FROM version_feedback vf WHERE vf.version_id = v.id AND vf.comment_id = c.id AND vf.status = 'open'
        ))) AS openComments
    FROM projects p JOIN page_versions v ON v.id = p.active_version_id
    JOIN previews pv ON pv.id = p.preview_id
    WHERE p.portfolio_id = ? AND p.archived_at IS NULL AND p.deleted_at IS NULL ORDER BY p.created_at, p.rowid
  `).all(id) as (Omit<PortfolioPage, 'hasThumbnail'> & { hasThumbnail: number; deployed: number; sourceUrl: string | null })[]
  return { name: portfolio.name, clientName: portfolio.client_name, pages: rows.map(({ deployed: _deployed, hasThumbnail, sourceUrl, ...page }) => {
    const url = sourceUrl ? URL.parse(sourceUrl) : null
    return { ...page, hasThumbnail: Boolean(hasThumbnail), ...(url && { pathLabel: url.hostname + url.pathname }) }
  }), approvedPages: rows.filter((page) => page.reviewStatus === 'approved').length,
  deployedPages: rows.filter((page) => page.deployed).length }
}

export const portfolioRouter = Router()

portfolioRouter.get('/portfolios', ownerOnly, async (_req, res) => res.json({ portfolios: await listPortfolios() }))
portfolioRouter.get('/client-projects/review', async (req, res) => {
  const ids = await clientProjectIds(req)
  const projects = await Promise.all(ids.map(async (id) => ({ id, ...await portfolioReview(id) })))
  await recordAudit({ actor: 'Link holder', role: 'guest', action: 'client_projects.opened', targetId: 'client-projects',
    after: { projectCount: projects.length } })
  res.json({ projects })
})
portfolioRouter.patch('/portfolios/:portfolioId', ownerOnly, async (req, res) => {
  const id = idField(req.params.portfolioId)
  const name = textField(req.body?.name, 'Project name')
  const clientName = req.body?.clientName === '' || req.body?.clientName == null
    ? null : textField(req.body.clientName, 'Client name')
  const portfolio = await transaction(async () => {
    const row = await requireActivePortfolio(id)
    await db.prepare('UPDATE portfolios SET name = ?, client_name = ? WHERE id = ?').run(name, clientName, id)
    await recordAudit({ actor: ownerName, role: 'owner', portfolioId: id, action: 'project_updated', targetId: id,
      before: { name: row.name }, after: { name } })
    return portfolioFrom({ ...row, name, client_name: clientName })
  })
  res.json({ portfolio })
})
portfolioRouter.post('/portfolios/:portfolioId/cancel', ownerOnly, async (req, res) => {
  const id = idField(req.params.portfolioId)
  res.json({ portfolio: await cancelPortfolio(id, textField(req.body?.reason, 'Reason', 300)) })
})
portfolioRouter.patch('/projects/:projectId/archive', ownerOnly, async (req, res) => {
  const id = idField(req.params.projectId)
  if (typeof req.body?.archived !== 'boolean') throw new ApiError(400, 'Select whether to archive or restore the landing page.')
  res.json({ project: await setPageArchived(id, req.body.archived, textField(req.body?.reason, 'Reason', 300)) })
})
portfolioRouter.post('/projects/:projectId/duplicate', ownerOnly, async (req, res) => {
  const id = idField(req.params.projectId)
  res.status(201).json({ project: await duplicatePage(id, textField(req.body?.name, 'Page name')) })
})
portfolioRouter.delete('/projects/:projectId/page', ownerOnly, async (req, res) => {
  await deletePage(idField(req.params.projectId))
  res.sendStatus(204)
})

async function requirePortfolioGrant(req: Parameters<RequestHandler>[0]) {
  const id = idField(req.params.portfolioId)
  if (!await canUsePortfolioShare(req, id)) throw new ApiError(404, 'This project link is unavailable or has been revoked.')
  return id
}

portfolioRouter.get('/portfolios/:portfolioId/review', async (req, res) => {
  const id = await requirePortfolioGrant(req)
  const review = await portfolioReview(id)
  await recordAudit({ actor: 'Link holder', role: 'guest', portfolioId: id, action: 'review.link_opened', targetId: id })
  res.json(review)
})
portfolioRouter.get('/portfolios/:portfolioId/review/:projectId/thumbnail', async (req, res) => {
  const portfolioId = await requirePortfolioGrant(req)
  const pageId = idField(req.params.projectId)
  const page = await db.prepare(`SELECT preview_id FROM projects WHERE id = ? AND portfolio_id = ?
    AND archived_at IS NULL AND deleted_at IS NULL AND active_version_id IS NOT NULL`).get(pageId, portfolioId)
  if (!page) throw new ApiError(404, 'Thumbnail not found.')
  const image = await ensureProjectThumbnail(pageId)
  if (image) { res.attachment('preview.jpg').type('jpeg').send(Buffer.from(image)); return }
  if (page.preview_id === 'demo') { res.attachment('preview.jpg').sendFile(resolve(previewsDir, 'demo', 'lounge.jpg')); return }
  throw new ApiError(404, 'Thumbnail not found.')
})
