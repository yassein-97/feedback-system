import { db } from './database.ts'
import type { Analytics, ClientActivity, Notifications, ProductionPeriod, ReviewStatus } from '../shared/workflow.ts'

type ActivityRow = Omit<ClientActivity, 'read'> & { read_at: string | null }
const activityQuery = `
  SELECT a.id, a.project_id AS projectId, p.name AS projectName, a.comment_id AS commentId,
    a.kind, a.author, a.created_at AS createdAt, a.read_at
  FROM client_activity a JOIN projects p ON p.id = a.project_id JOIN portfolios f ON f.id = p.portfolio_id
  LEFT JOIN comments c ON c.id = a.comment_id
  WHERE p.archived_at IS NULL AND p.deleted_at IS NULL AND f.cancelled_at IS NULL AND c.deleted_at IS NULL
`

async function activity(commentsOnly: boolean, limit: number): Promise<ClientActivity[]> {
  const where = commentsOnly ? "AND a.kind = 'comment'" : ''
  const rows = await db.prepare(activityQuery + where + ' ORDER BY a.created_at DESC, a.id DESC LIMIT ?').all(limit) as ActivityRow[]
  return rows.map(({ read_at, ...row }) => ({ ...row, read: Boolean(read_at) }))
}

export async function notifications(): Promise<Notifications> {
  const unread = await db.prepare(`SELECT COUNT(*) AS total FROM client_activity a JOIN projects p ON p.id = a.project_id
    JOIN portfolios f ON f.id = p.portfolio_id LEFT JOIN comments c ON c.id = a.comment_id
    WHERE a.kind = 'comment' AND a.read_at IS NULL AND p.archived_at IS NULL AND p.deleted_at IS NULL
      AND f.cancelled_at IS NULL AND c.deleted_at IS NULL`).get()
  return { items: await activity(true, 20), unread: Number(unread?.total) }
}

export async function markNotificationsRead(scope: 'one' | 'through', id: number) {
  const comparison = scope === 'one' ? '=' : '<='
  await db.prepare("UPDATE client_activity SET read_at = ? WHERE kind = 'comment' AND read_at IS NULL AND id " + comparison + ' ?')
    .run(new Date().toISOString(), id)
  return notifications()
}

type AnalyticsProject = { created_at: string; approved_at: string | null; review_status: ReviewStatus; revision_count: number }
const key = (date: Date) => date.toISOString().slice(0, 10)
const weekStart = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(),
  date.getUTCDate() - (date.getUTCDay() + 6) % 7))
const monthStart = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))

function localDateFormatter(zone: unknown) {
  const options = { year: 'numeric', month: '2-digit', day: '2-digit' } as const
  try {
    if (typeof zone === 'string' && zone.length < 100) return new Intl.DateTimeFormat('en-CA', { ...options, timeZone: zone })
  } catch { /* An unknown zone uses UTC. */ }
  return new Intl.DateTimeFormat('en-CA', { ...options, timeZone: 'UTC' })
}

export async function workspaceAnalytics(zone: unknown, now = new Date()): Promise<Analytics> {
  const formatter = localDateFormatter(zone)
  function localDate(instant: Date) {
    const parts = Object.fromEntries(formatter.formatToParts(instant).map(({ type, value }) => [type, value]))
    return new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)))
  }
  const today = localDate(now)
  const week = weekStart(today)
  const month = monthStart(today)
  const weekly: ProductionPeriod[] = Array.from({ length: 8 }, (_, index) => ({
    start: key(new Date(Date.UTC(week.getUTCFullYear(), week.getUTCMonth(), week.getUTCDate() - (7 - index) * 7))), count: 0,
  }))
  const monthly: ProductionPeriod[] = Array.from({ length: 6 }, (_, index) => ({
    start: key(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - (5 - index), 1))), count: 0,
  }))
  const weeks = new Map(weekly.map((period) => [period.start, period]))
  const months = new Map(monthly.map((period) => [period.start, period]))
  const projects = await db.prepare(`SELECT p.created_at, p.approved_at, p.review_status, p.revision_count
    FROM projects p JOIN portfolios f ON f.id = p.portfolio_id
    WHERE p.archived_at IS NULL AND p.deleted_at IS NULL AND f.cancelled_at IS NULL`).all() as AnalyticsProject[]
  const status = { awaiting_review: 0, changes_requested: 0, approved: 0 }
  let revisions = 0
  let approvalHours = 0
  for (const project of projects) {
    status[project.review_status] += 1
    revisions += project.revision_count
    if (project.approved_at) approvalHours += (Date.parse(project.approved_at) - Date.parse(project.created_at)) / 3_600_000
    const created = localDate(new Date(project.created_at))
    const weekPeriod = weeks.get(key(weekStart(created)))
    const monthPeriod = months.get(key(monthStart(created)))
    if (weekPeriod) weekPeriod.count += 1
    if (monthPeriod) monthPeriod.count += 1
  }
  const count = (await db.prepare(`
    SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status = 'resolved') AS resolved
    FROM comments c JOIN projects p ON p.id = c.project_id JOIN portfolios f ON f.id = p.portfolio_id
    WHERE c.is_owner = 0 AND c.deleted_at IS NULL AND p.archived_at IS NULL AND p.deleted_at IS NULL AND f.cancelled_at IS NULL
  `).get())!
  const total = projects.length
  return {
    total, createdThisWeek: weekly.at(-1)!.count, createdThisMonth: monthly.at(-1)!.count,
    status, comments: { total: Number(count.total), resolved: Number(count.resolved), unresolved: Number(count.total) - Number(count.resolved) },
    averageApprovalHours: status.approved ? approvalHours / status.approved : null,
    averageRevisions: total ? revisions / total : null,
    approvalRate: total ? status.approved / total : null,
    activity: await activity(false, 8), weekly, monthly,
  }
}
