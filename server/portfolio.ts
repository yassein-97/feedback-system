import { Router } from 'express'
import type { RequestHandler } from 'express'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { recordAudit } from './audit.ts'
import { isOwner } from './auth.ts'
import { ownerName, previewsDir } from './config.ts'
import { createProject, db, findProject, findProjectThumbnail, insertImportedPage, transaction } from './database.ts'
import type { ImportedPreview } from './database.ts'
import { ApiError } from './http.ts'
import { activePortfolioShare, canUsePortfolioShare, clientProjectIds, revokePageShares, revokePortfolioShares } from './review-access.ts'
import type { Portfolio, PortfolioPage, PortfolioReview, ProjectType } from '../shared/portfolio.ts'

type PortfolioRow = { id: string; name: string; client_name: string | null; created_at: string; cancelled_at: string | null; project_type: ProjectType }

const ownerOnly: RequestHandler = (req, _res, next) => {
  if (req.get('Authorization') !== undefined || !isOwner(req)) throw new ApiError(403, 'Only staff can manage projects.')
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

function findPortfolio(id: string) {
  return db.prepare('SELECT * FROM portfolios WHERE id = ?').get(id) as PortfolioRow | undefined
}

export function requireActivePortfolio(id: string) {
  const row = findPortfolio(id)
  if (!row) throw new ApiError(404, 'Project not found.')
  if (row.cancelled_at) throw new ApiError(409, 'This project has been cancelled.')
  return row
}

function portfolioFrom(row: PortfolioRow): Portfolio {
  return { id: row.id, name: row.name, clientName: row.client_name, createdAt: row.created_at,
    cancelledAt: row.cancelled_at, activeShare: !row.cancelled_at && activePortfolioShare(row.id), type: row.project_type }
}

export function findCreatedPortfolio(key: string | undefined, fingerprint: string) {
  if (!key) return
  const row = db.prepare('SELECT fingerprint, portfolio_id, page_ids FROM portfolio_creation_requests WHERE request_key = ?').get(key)
  if (!row) return
  if (row.fingerprint !== fingerprint) throw new ApiError(409, 'This project request was already used with different details.')
  const portfolio = portfolioFrom(findPortfolio(row.portfolio_id as string)!)
  const projects = (JSON.parse(row.page_ids as string) as string[]).map(findProject).filter((page) => page !== undefined)
  return { portfolio, projects }
}

export function createImportedPortfolio(name: string, type: ProjectType, pages: ImportedPreview[], key: string | undefined, fingerprint: string) {
  return transaction(() => {
    const previous = findCreatedPortfolio(key, fingerprint)
    if (previous) return { ...previous, created: false }
    const id = randomUUID()
    db.prepare('INSERT INTO portfolios (id, name, created_at, project_type) VALUES (?, ?, ?, ?)')
      .run(id, name, new Date().toISOString(), type)
    const usedNames = new Set<string>()
    const projects = pages.map((page, index) => {
      let pageName = type === 'single' ? name : page.name
      if (usedNames.has(pageName.toLowerCase())) pageName = `${pageName.slice(0, 92)} (${index + 1})`
      usedNames.add(pageName.toLowerCase())
      return insertImportedPage(pageName, page, id)
    })
    if (key) db.prepare('INSERT INTO portfolio_creation_requests VALUES (?, ?, ?, ?)')
      .run(key, fingerprint, id, JSON.stringify(projects.map(({ id }) => id)))
    recordAudit({ actor: 'workspace-owner', role: 'owner', portfolioId: id, action: 'project.created', targetId: id,
      after: { type, pageCount: projects.length } })
    return { portfolio: portfolioFrom(findPortfolio(id)!), projects, created: true }
  })
}

export function listPortfolios() {
  const rows = db.prepare('SELECT * FROM portfolios ORDER BY name COLLATE NOCASE, id').all() as PortfolioRow[]
  return rows.map(portfolioFrom)
}

function requirePage(id: string) {
  const page = findProject(id)
  if (!page) throw new ApiError(404, 'Landing page not found.')
  requireActivePortfolio(page.portfolioId)
  return page
}

export function setPageArchived(id: string, archived: boolean, reason: string) {
  return transaction(() => {
    const page = requirePage(id)
    if (Boolean(page.archivedAt) === archived) return page
    const now = new Date().toISOString()
    db.prepare('UPDATE projects SET archived_at = ? WHERE id = ?').run(archived ? now : null, id)
    if (archived) revokePageShares(id, now)
    recordAudit({ actor: ownerName, role: 'owner', portfolioId: page.portfolioId, pageId: id,
      action: archived ? 'page_archived' : 'page_restored', targetId: id,
      before: { archivedAt: page.archivedAt }, after: { archivedAt: archived ? now : null, reason } })
    return findProject(id)!
  })
}

function deletePage(id: string) {
  transaction(() => {
    // Retain the review and its immutable history while removing all page access.
    const page = db.prepare('SELECT portfolio_id, deleted_at FROM projects WHERE id = ?').get(id)
    if (!page) throw new ApiError(404, 'Landing page not found.')
    if (page.deleted_at) return
    const portfolioId = page.portfolio_id as string
    requireActivePortfolio(portfolioId)
    const deletedAt = new Date().toISOString()
    db.prepare('UPDATE projects SET deleted_at = ? WHERE id = ?').run(deletedAt, id)
    revokePageShares(id, deletedAt)
    db.prepare('DELETE FROM preview_sessions WHERE page_id = ?').run(id)
    recordAudit({ actor: ownerName, role: 'owner', portfolioId, pageId: id,
      action: 'page_deleted', targetId: id, before: { deletedAt: null }, after: { deletedAt } })
  })
}

export function cancelPortfolio(id: string, reason: string) {
  return transaction(() => {
    const portfolio = findPortfolio(id)
    if (!portfolio) throw new ApiError(404, 'Project not found.')
    if (portfolio.cancelled_at) return portfolioFrom(portfolio)
    const at = new Date().toISOString()
    db.prepare('UPDATE portfolios SET cancelled_at = ? WHERE id = ?').run(at, id)
    revokePortfolioShares(id, at)
    for (const page of db.prepare('SELECT id FROM projects WHERE portfolio_id = ?').all(id)) {
      revokePageShares(page.id as string, at)
    }
    recordAudit({ actor: ownerName, role: 'owner', portfolioId: id, action: 'project_cancelled', targetId: id,
      before: { cancelledAt: null }, after: { cancelledAt: at, reason } })
    return portfolioFrom({ ...portfolio, cancelled_at: at })
  })
}

function duplicatePage(id: string, name: string) {
  return transaction(() => {
    const source = requirePage(id)
    const page = createProject(name, source.preview.id, source.portfolioId)
    recordAudit({ actor: ownerName, role: 'owner', portfolioId: source.portfolioId, pageId: page.id,
      action: 'page_duplicated', targetId: page.id, after: { sourcePageId: id } })
    return page
  })
}

export function portfolioReview(id: string): PortfolioReview {
  const portfolio = requireActivePortfolio(id)
  const rows = db.prepare(`
    SELECT p.id, p.name, p.created_at AS createdAt, p.review_status AS reviewStatus,
      v.number AS versionNumber, v.name AS versionName, pv.source_url AS sourceUrl,
      p.deployed_version_id IS NOT NULL AS deployed,
      (pv.thumbnail IS NOT NULL OR pv.id = 'demo' OR EXISTS (
        SELECT 1 FROM artifact_thumbnails t WHERE t.artifact_id = v.artifact_id
      )) AS hasThumbnail,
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

portfolioRouter.get('/portfolios', ownerOnly, (_req, res) => res.json({ portfolios: listPortfolios() }))
portfolioRouter.get('/client-projects/review', (req, res) => {
  const ids = clientProjectIds(req)
  const projects = ids.map((id) => ({ id, ...portfolioReview(id) }))
  recordAudit({ actor: 'Link holder', role: 'guest', action: 'client_projects.opened', targetId: 'client-projects',
    after: { projectCount: projects.length } })
  res.json({ projects })
})
portfolioRouter.patch('/portfolios/:portfolioId', ownerOnly, (req, res) => {
  const id = idField(req.params.portfolioId)
  const name = textField(req.body?.name, 'Project name')
  const clientName = req.body?.clientName === '' || req.body?.clientName == null
    ? null : textField(req.body.clientName, 'Client name')
  const portfolio = transaction(() => {
    const row = requireActivePortfolio(id)
    db.prepare('UPDATE portfolios SET name = ?, client_name = ? WHERE id = ?').run(name, clientName, id)
    recordAudit({ actor: ownerName, role: 'owner', portfolioId: id, action: 'project_updated', targetId: id,
      before: { name: row.name }, after: { name } })
    return portfolioFrom({ ...row, name, client_name: clientName })
  })
  res.json({ portfolio })
})
portfolioRouter.post('/portfolios/:portfolioId/cancel', ownerOnly, (req, res) => {
  const id = idField(req.params.portfolioId)
  res.json({ portfolio: cancelPortfolio(id, textField(req.body?.reason, 'Reason', 300)) })
})
portfolioRouter.patch('/projects/:projectId/archive', ownerOnly, (req, res) => {
  const id = idField(req.params.projectId)
  if (typeof req.body?.archived !== 'boolean') throw new ApiError(400, 'Select whether to archive or restore the landing page.')
  res.json({ project: setPageArchived(id, req.body.archived, textField(req.body?.reason, 'Reason', 300)) })
})
portfolioRouter.post('/projects/:projectId/duplicate', ownerOnly, (req, res) => {
  const id = idField(req.params.projectId)
  res.status(201).json({ project: duplicatePage(id, textField(req.body?.name, 'Page name')) })
})
portfolioRouter.delete('/projects/:projectId/page', ownerOnly, (req, res) => {
  deletePage(idField(req.params.projectId))
  res.sendStatus(204)
})

function requirePortfolioGrant(req: Parameters<RequestHandler>[0]) {
  const id = idField(req.params.portfolioId)
  if (!canUsePortfolioShare(req, id)) throw new ApiError(404, 'This project link is unavailable or has been revoked.')
  return id
}

portfolioRouter.get('/portfolios/:portfolioId/review', (req, res) => {
  const id = requirePortfolioGrant(req)
  const review = portfolioReview(id)
  recordAudit({ actor: 'Link holder', role: 'guest', portfolioId: id, action: 'review.link_opened', targetId: id })
  res.json(review)
})
portfolioRouter.get('/portfolios/:portfolioId/review/:projectId/thumbnail', (req, res) => {
  const portfolioId = requirePortfolioGrant(req)
  const pageId = idField(req.params.projectId)
  const page = db.prepare(`SELECT preview_id FROM projects WHERE id = ? AND portfolio_id = ?
    AND archived_at IS NULL AND deleted_at IS NULL AND active_version_id IS NOT NULL`).get(pageId, portfolioId)
  if (!page) throw new ApiError(404, 'Thumbnail not found.')
  const image = findProjectThumbnail(pageId)
  if (image) { res.attachment('preview.jpg').type('jpeg').send(Buffer.from(image)); return }
  if (page.preview_id === 'demo') { res.attachment('preview.jpg').sendFile(resolve(previewsDir, 'demo', 'lounge.jpg')); return }
  throw new ApiError(404, 'Thumbnail not found.')
})
