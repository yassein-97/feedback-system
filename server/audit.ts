import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type { RequestHandler } from 'express'
import { db } from './database.ts'

const requests = new AsyncLocalStorage<string>()
export const correlateRequest: RequestHandler = (_req, res, next) => {
  const id = randomUUID()
  res.set('X-Request-Id', id)
  requests.run(id, next)
}

type AuditValues = Record<string, string | number | boolean | null>

function auditJson(values?: AuditValues) {
  if (!values) return null
  return JSON.stringify(values, (_key, value: unknown) => typeof value === 'string' ? value
    .replace(/\bBearer\s+[A-Za-z0-9._~-]+/gi, 'Bearer [redacted]')
    .replace(/\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi, '[redacted email]')
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, '[redacted token]') : value)
}

export async function recordAudit(event: {
  actor: string; role: string; action: string; pageId?: string; portfolioId?: string;
  targetId: string; before?: AuditValues; after?: AuditValues; versionId?: string; roundId?: string;
}) {
  const portfolioId = event.portfolioId ?? (event.pageId
    ? (await db.prepare('SELECT portfolio_id FROM projects WHERE id = ?').get(event.pageId))?.portfolio_id as string | undefined
    : undefined)
  await db.prepare(`INSERT INTO audit_events
    (id, actor, role, action, occurred_at, portfolio_id, page_id, version_id, round_id, target_id, before_json, after_json, correlation_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(randomUUID(), event.actor, event.role, event.action, new Date().toISOString(), portfolioId ?? null,
      event.pageId ?? null, event.versionId ?? null, event.roundId ?? null, event.targetId,
      auditJson(event.before), auditJson(event.after), requests.getStore() ?? randomUUID())
}
