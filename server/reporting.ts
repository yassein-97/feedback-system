import { Router } from 'express'
import type { Request, RequestHandler, Response } from 'express'
import { db } from './database.ts'
import { isOwner } from './auth.ts'
import { ownerName } from './config.ts'
import { ApiError } from './http.ts'
import { performance } from './reporting-metrics.ts'
import type { MetricApproval, MetricHistory, MetricRound } from './reporting-metrics.ts'
import { sendContent } from './response-content.ts'
import { operationalStatuses } from '../shared/reporting.ts'
import type { AuditEvent, AuditLog, OperationalStatus, ReviewReport, ReviewReportPage } from '../shared/reporting.ts'

const sevenDaysMs = 7 * 24 * 60 * 60 * 1000
type ActivePage = Omit<ReviewReportPage, 'owner' | 'status' | 'aging'> & {
  reviewStatus: string; roundState: string | null; roundNumber: number | null; versionId: string | null; deployedVersionId: string | null
}

function field(value: unknown, maxLength = 100) {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || value.length > maxLength) throw new ApiError(400, 'Invalid report filter.')
  return value.trim() || null
}

function dateField(value: unknown) {
  const date = field(value, 10)
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))
    || new Date(date).toISOString().slice(0, 10) !== date)) throw new ApiError(400, 'Use a valid date for report filters.')
  return date
}

function period(query: Request['query']) {
  const from = dateField(query.from)
  const to = dateField(query.to)
  if (from && to && from > to) throw new ApiError(400, 'The end date must be on or after the start date.')
  return { from, to }
}

function operationalStatus(row: ActivePage, now: number): OperationalStatus {
  if (!row.versionId) return 'draft'
  if (row.reviewStatus === 'approved') return row.deployedVersionId === row.versionId ? 'approved' : 'approved_not_deployed'
  if (row.roundState === 'submitted' || row.reviewStatus === 'changes_requested') return 'in_revision'
  if (row.dueAt && Date.parse(row.dueAt) <= now) return 'overdue'
  return row.roundNumber && row.roundNumber > 1 ? 'awaiting_rereview' : 'awaiting_review'
}

async function matchingPages(query: Request['query'], now: number) {
  const project = field(query.project)
  const owner = field(query.owner)
  const client = field(query.client)
  const status = field(query.status)
  if (status && !Object.hasOwn(operationalStatuses, status)) throw new ApiError(400, 'Unknown review status.')
  const data = await db.prepare(`
    SELECT p.id, p.name, p.portfolio_id AS portfolioId, f.name AS portfolioName, f.client_name AS clientName,
      p.created_at AS createdAt, p.review_status AS reviewStatus, p.active_version_id AS versionId,
      p.deployed_version_id AS deployedVersionId, r.state AS roundState, r.number AS roundNumber,
      r.sent_at AS reviewSentAt, r.due_at AS dueAt,
      (SELECT COUNT(*) FROM comments c WHERE c.project_id = p.id AND c.deleted_at IS NULL AND c.mandatory = 1
        AND ((c.version_id = p.active_version_id AND c.status = 'open') OR EXISTS (
          SELECT 1 FROM version_feedback vf WHERE vf.version_id = p.active_version_id AND vf.comment_id = c.id AND vf.status = 'open'
        ))) AS mandatoryComments,
      (SELECT MAX(occurred_at) FROM audit_events e WHERE e.page_id = p.id
        AND e.action = 'version.capture_failed' AND e.occurred_at > COALESCE(v.activated_at, '')) AS captureFailedAt
    FROM projects p JOIN portfolios f ON f.id = p.portfolio_id
    LEFT JOIN page_versions v ON v.id = p.active_version_id
    LEFT JOIN review_rounds r ON r.id = (SELECT id FROM review_rounds WHERE page_id = p.id
      AND version_id = p.active_version_id ORDER BY number DESC LIMIT 1)
    WHERE p.archived_at IS NULL AND p.deleted_at IS NULL AND f.cancelled_at IS NULL
      AND (? IS NULL OR p.portfolio_id = ?) AND (? IS NULL OR f.client_name = ?)
    ORDER BY p.created_at DESC, p.id
  `).all(project, project, client, client) as ActivePage[]
  const pages: ReviewReportPage[] = []
  for (const row of data) {
    const state = operationalStatus(row, now)
    const matchesStatus = !status || status === state || (status === 'approved' && state === 'approved_not_deployed')
    if (!matchesStatus || (owner && owner !== ownerName)) continue
    const { reviewStatus: _status, roundState: _state, roundNumber: _round, versionId: _version,
      deployedVersionId: _deployed, ...page } = row
    const pending = state === 'awaiting_review' || state === 'awaiting_rereview' || state === 'overdue'
    pages.push({ ...page, owner: ownerName, status: state,
      aging: Boolean(pending && row.reviewSentAt && now - Date.parse(row.reviewSentAt) >= sevenDaysMs) })
  }
  return pages
}

async function reportMetrics(pages: ReviewReportPage[], inPeriod: (at: string) => boolean) {
  const histories = new Map<string, MetricHistory>(pages.map((page) => [page.id, {
    rounds: [], approvals: [], approved: page.status === 'approved' || page.status === 'approved_not_deployed',
  }]))
  const scope = JSON.stringify(Array.from(histories.keys()))
  const rounds = await db.prepare(`SELECT page_id AS pageId, number, sent_at AS sentAt, submitted_at AS submittedAt
    FROM review_rounds WHERE page_id IN (SELECT value FROM json_each(?))
    ORDER BY page_id, number`).all(scope) as (MetricRound & { pageId: string })[]
  for (const round of rounds) histories.get(round.pageId)?.rounds.push(round)
  const approvals = await db.prepare(`SELECT a.page_id AS pageId, r.number, a.approved_at AS approvedAt
    FROM approval_decisions a JOIN review_rounds r ON r.id = a.round_id
    WHERE a.revoked_at IS NULL AND a.page_id IN (SELECT value FROM json_each(?))
    ORDER BY a.page_id, a.approved_at, a.id`).all(scope) as (MetricApproval & { pageId: string })[]
  for (const approval of approvals) histories.get(approval.pageId)?.approvals.push(approval)
  return performance(histories.values(), inPeriod)
}

export async function reviewReport(query: Request['query'], now = Date.now()): Promise<ReviewReport> {
  const dates = period(query)
  const inPeriod = (at: string) => {
    const day = at.slice(0, 10)
    return (!dates.from || day >= dates.from) && (!dates.to || day <= dates.to)
  }
  const matching = await matchingPages(query, now)
  const pages = matching.filter((page) => inPeriod(page.reviewSentAt ?? page.createdAt))
  const counts: ReviewReport['counts'] = { active: pages.length, draft: 0, awaiting_review: 0, awaiting_rereview: 0,
    in_revision: 0, overdue: 0, approved: 0, approved_not_deployed: 0 }
  for (const page of pages) counts[page.status] += 1
  counts.approved += counts.approved_not_deployed
  const portfolios = await db.prepare('SELECT id, name FROM portfolios WHERE cancelled_at IS NULL ORDER BY name COLLATE NOCASE')
    .all() as ReviewReport['options']['portfolios']
  const clients = (await db.prepare(`SELECT DISTINCT client_name AS name FROM portfolios WHERE client_name IS NOT NULL
    AND cancelled_at IS NULL ORDER BY name COLLATE NOCASE`).all()).map((row) => row.name as string)
  return { pages, counts, options: { portfolios, owners: [ownerName], clients }, period: dates,
    metrics: await reportMetrics(matching, inPeriod), tasksAvailable: false }
}

type AuditRow = Omit<AuditEvent, 'pageDeleted'> & { pageDeleted: number }
const auditQuery = `SELECT e.id, e.action, e.actor, e.role, e.occurred_at AS occurredAt, e.portfolio_id AS portfolioId,
  e.page_id AS pageId, p.name AS pageName, p.deleted_at IS NOT NULL AS pageDeleted,
  e.version_id AS versionId, e.round_id AS roundId, e.target_id AS targetId,
  e.before_json AS before, e.after_json AS after, e.correlation_id AS correlationId
  FROM audit_events e LEFT JOIN projects p ON p.id = e.page_id
  WHERE (? IS NULL OR e.page_id = ?) AND (? IS NULL OR instr(lower(e.actor), lower(?)) > 0)
    AND (? IS NULL OR e.action = ?) AND (? IS NULL OR e.occurred_at >= ?)
    AND (? IS NULL OR substr(e.occurred_at, 1, 10) <= ?)`
const auditPageQuery = auditQuery + ` AND (? IS NULL OR (e.occurred_at, e.id) < (?, ?))
  ORDER BY e.occurred_at DESC, e.id DESC LIMIT ?`

function auditFilters(query: Request['query']) {
  const { from, to } = period(query)
  const filters = [field(query.page), field(query.actor), field(query.action), from, to]
  return filters.flatMap((value) => [value, value])
}

export async function auditLog(query: Request['query']): Promise<AuditLog> {
  const cursorAt = field(query.beforeAt, 40)
  const cursorId = field(query.beforeId, 100)
  if (Boolean(cursorAt) !== Boolean(cursorId) || (cursorAt && !Number.isFinite(Date.parse(cursorAt)))) {
    throw new ApiError(400, 'Invalid audit cursor.')
  }
  const items = await db.prepare(auditPageQuery).all(...auditFilters(query), cursorAt, cursorAt, cursorId, 51) as AuditRow[]
  const pages = await db.prepare('SELECT id, name FROM projects ORDER BY name COLLATE NOCASE').all() as AuditLog['pages']
  const actions = (await db.prepare('SELECT DISTINCT action FROM audit_events ORDER BY action').all()).map((row) => row.action as string)
  const next = items.length > 50 ? { at: items[49].occurredAt, id: items[49].id } : null
  return { items: items.slice(0, 50).map(({ pageDeleted, ...event }) => ({ ...event, pageDeleted: Boolean(pageDeleted) })), next, pages, actions }
}

export function csvRow(values: (string | number | null)[]) {
  return values.map((value) => {
    let text = value == null ? '' : String(value)
    if (typeof value === 'string' && /^[\s\ufeff]*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text
    return '"' + text.replaceAll('"', '""') + '"'
  }).join(',') + '\r\n'
}

type CsvRow = (string | number | null)[]

async function csvDownload(res: Response, name: string, fields: string[], rows: Iterable<CsvRow> | AsyncIterable<CsvRow>) {
  const chunks = [csvRow(fields)]
  let size = chunks[0].length
  for await (const row of rows) {
    const line = csvRow(row)
    size += Buffer.byteLength(line)
    if (size > 16 * 1024 * 1024) throw new ApiError(413, 'This export is too large. Narrow the report filters and try again.')
    chunks.push(line)
  }
  res.attachment(name).type('text/csv; charset=utf-8')
  await sendContent(res, chunks.join(''))
}

const staffOnly: RequestHandler = async (req, _res, next) => {
  if (req.get('Authorization') || !await isOwner(req)) throw new ApiError(403, 'Only staff can view reporting.')
  next()
}
export const reportingRouter = Router()
reportingRouter.get('/reports/reviews', staffOnly, async (req, res) => res.json(await reviewReport(req.query)))
reportingRouter.get('/reports/reviews/export', staffOnly, async (req, res) => {
  const { pages } = await reviewReport(req.query)
  await csvDownload(res, 'review-report.csv', ['Project', 'Landing page', 'Owner', 'Client', 'Status', 'Created (UTC)',
    'Review sent (UTC)', 'Due (UTC)', 'Mandatory feedback', 'Aging review', 'Last capture failure (UTC)', 'Review path'],
  pages.map((page) => [page.portfolioName, page.name, page.owner, page.clientName,
    operationalStatuses[page.status], page.createdAt, page.reviewSentAt, page.dueAt, page.mandatoryComments,
    page.aging ? 'Yes' : 'No', page.captureFailedAt, '/review/' + page.id]))
})
reportingRouter.get('/reports/audit', staffOnly, async (req, res) => res.json(await auditLog(req.query)))
reportingRouter.get('/reports/audit/export', staffOnly, async (req, res) => {
  async function* rows(): AsyncGenerator<CsvRow> {
    const filters = auditFilters(req.query)
    const pageSize = 250
    const query = db.prepare(auditPageQuery)
    let cursorAt: string | null = null
    let cursorId: string | null = null
    while (true) {
      const events = await query.all(...filters, cursorAt, cursorAt, cursorId, pageSize) as AuditRow[]
      for (const event of events) {
        yield [event.occurredAt, event.action, event.actor, event.role, event.portfolioId, event.pageId, event.versionId,
          event.roundId, event.targetId, event.correlationId, event.before, event.after]
      }
      if (events.length < pageSize) return
      const last = events[events.length - 1]
      cursorAt = last.occurredAt
      cursorId = last.id
    }
  }
  await csvDownload(res, 'review-audit.csv', ['Timestamp (UTC)', 'Action', 'Actor', 'Role', 'Project', 'Page', 'Version',
    'Round', 'Target', 'Correlation ID', 'Before', 'After'], rows())
})
