import { randomUUID } from 'node:crypto'
import { db } from './database.ts'
import type { GoogleGuest } from './google-identity.ts'
import { ApiError } from './http.ts'
import { verifiedApprover } from './review-access.ts'
import { assertRoundOpen, auditReview, feedbackCounts } from './review-versions.ts'
import type { currentReview, ReviewActor } from './review-versions.ts'

async function activeDecision(versionId: string) {
  return (await db.prepare('SELECT id, approver_actor FROM approval_decisions WHERE version_id = ? AND revoked_at IS NULL')
    .get(versionId)) as { id: string; approver_actor: string | null } | undefined
}

export async function approvalProgress(versionId: string) {
  return { count: Number(Boolean(await activeDecision(versionId))), required: 1 }
}

async function canRevokeDecision(decision: NonNullable<Awaited<ReturnType<typeof activeDecision>>>, pageId: string, versionId: string,
  actor: ReviewActor, google?: GoogleGuest,
) {
  if (actor.role === 'owner' || decision.approver_actor === actor.actor) return true
  // Earlier decisions recorded reviewer ownership through verified votes.
  return decision.approver_actor === null && await verifiedApprover(pageId, google) && Boolean(await db.prepare(`
    SELECT 1 FROM version_approvals WHERE version_id = ? AND approver_key = ? AND revoked_at IS NULL
  `).get(versionId, google?.subject_hash ?? ''))
}

export async function canRevokeApproval(pageId: string, versionId: string, actor: ReviewActor, google?: GoogleGuest) {
  const decision = await activeDecision(versionId)
  return Boolean(decision && await canRevokeDecision(decision, pageId, versionId, actor, google))
}

export async function submitApproval(context: Awaited<ReturnType<typeof currentReview>>, actor: ReviewActor, author: string,
  acknowledgeOpen: boolean,
) {
  const { page, version, round } = context
  const existing = await activeDecision(version.id)
  if (existing?.approver_actor === actor.actor) return { id: existing.id }
  if (existing) throw new ApiError(409, 'This page has already been approved.')
  // Submission locks feedback, while a decision can still be recorded once required feedback is resolved.
  if (round.state !== 'submitted') assertRoundOpen(round)
  const { mandatoryOpen, optionalOpen } = await feedbackCounts(page.id, version.id)
  if (mandatoryOpen) throw new ApiError(409, 'Resolve all mandatory feedback before approving this page.')
  if (optionalOpen && !acknowledgeOpen) throw new ApiError(409, 'Confirm that optional feedback may remain open.')
  const at = new Date().toISOString()
  const id = randomUUID()
  await db.prepare('INSERT INTO approval_decisions (id,page_id,version_id,round_id,approved_at,approver_actor) VALUES (?,?,?,?,?,?)')
    .run(id, page.id, version.id, round.id, at, actor.actor)
  await db.prepare("UPDATE review_rounds SET state = 'approved' WHERE id = ?").run(round.id)
  await db.prepare("UPDATE projects SET review_status = 'approved', approved_at = ?, approved_by = ? WHERE id = ?")
    .run(at, author, page.id)
  await db.prepare(`INSERT INTO client_activity(project_id,kind,author,created_at) VALUES (?,'approval',?,?)`)
    .run(page.id, author, at)
  await auditReview(context, actor, 'approval.finalized', id, { after: { captured: Boolean(version.artifact_id), optionalOpen } })
  return { id }
}

export async function revokeApproval(context: Awaited<ReturnType<typeof currentReview>>, actor: ReviewActor, google: GoogleGuest | undefined, reason: string) {
  const { page, version, round } = context
  if (page.deployed_version_id === version.id) throw new ApiError(409, 'Use a post-launch change request for this published build.')
  const decision = await activeDecision(version.id)
  if (!decision) throw new ApiError(409, 'There is no final approval to revoke.')
  if (!await canRevokeDecision(decision, page.id, version.id, actor, google)) {
    throw new ApiError(403, 'Only the reviewer who approved this page or the workspace owner can revoke it.')
  }
  const at = new Date().toISOString()
  await db.prepare('UPDATE approval_decisions SET revoked_at = ? WHERE id = ?').run(at, decision.id)
  await db.prepare('UPDATE version_approvals SET revoked_at = ? WHERE version_id = ? AND revoked_at IS NULL').run(at, version.id)
  await db.prepare("UPDATE review_rounds SET state = 'open' WHERE id = ?").run(round.id)
  await db.prepare("UPDATE projects SET review_status = 'awaiting_review', approved_at = NULL, approved_by = NULL WHERE id = ?").run(page.id)
  await auditReview(context, actor, 'approval.revoked', decision.id, { after: { reason } })
}
