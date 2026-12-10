import { createHash, randomUUID } from 'node:crypto'
import { recordAudit } from './audit.ts'
import { db, transaction } from './database.ts'
import { ApiError } from './http.ts'
import { captureRegisteredBuild, storeArtifact } from './version-artifacts.ts'

type Page = {
  id: string; name: string; preview_id: string; portfolio_id: string; archived_at: string | null; cancelled_at: string | null;
  client_name: string | null;
  active_version_id: string | null; deployed_version_id: string | null; revision_limit: number | null;
  reminder_hours: number | null;
  review_status: 'awaiting_review' | 'changes_requested' | 'approved'; revision_count: number;
}
type Version = { id: string; page_id: string; number: number; name: string; author: string; created_at: string;
  activated_at: string | null; artifact_id: string | null; summary: string; legacy_approved_at: string | null;
  legacy_approved_by: string | null }
type RoundState = 'open' | 'paused' | 'submitted' | 'approved' | 'closed'
type Round = { id: string; version_id: string; number: number; state: RoundState; due_at: string | null;
  timezone: string; sent_at: string | null; submitted_at: string | null }
export type ReviewActor = { actor: string; role: 'owner' | 'guest' }
const timestamp = () => new Date().toISOString()

export function requireReviewPage(id: string) {
  const row = db.prepare(`SELECT p.*, f.cancelled_at, f.client_name FROM projects p JOIN portfolios f ON f.id = p.portfolio_id
    WHERE p.id = ? AND p.deleted_at IS NULL`).get(id) as Page | undefined
  if (!row) throw new ApiError(404, 'Landing page not found.')
  return row
}

export function assertPageWritable(page: Page) {
  if (page.archived_at || page.cancelled_at) throw new ApiError(409, 'This landing page is archived or cancelled.')
}

function insertVersion(pageId: string, fields: { name: string; author: string; summary: string; artifactId: string | null }, at: string) {
  const next = db.prepare('SELECT COALESCE(MAX(number),0)+1 AS number FROM page_versions WHERE page_id = ?').get(pageId)!.number as number
  const id = randomUUID()
  db.prepare(`INSERT INTO page_versions (id,page_id,number,name,author,created_at,summary,artifact_id) VALUES (?,?,?,?,?,?,?,?)`)
    .run(id, pageId, next, fields.name, fields.author, at, fields.summary, fields.artifactId)
  return id
}

export function getVersion(pageId: string, versionId: string) {
  const version = db.prepare('SELECT * FROM page_versions WHERE page_id = ? AND id = ?').get(pageId, versionId) as Version | undefined
  if (!version) throw new ApiError(404, 'Review version not found.')
  return version
}

export function getRound(versionId: string) {
  return db.prepare('SELECT * FROM review_rounds WHERE version_id = ?').get(versionId) as Round | undefined
}

export function roundState(round: Round) {
  return (round.state === 'open' || round.state === 'paused') && round.due_at && Date.parse(round.due_at) <= Date.now()
    ? 'overdue' as const : round.state
}

function approveLabel(version: Version) {
  return Boolean(db.prepare('SELECT 1 FROM approval_decisions WHERE version_id = ? AND revoked_at IS NULL').get(version.id))
}

export function reviewVersions(page: Page, owner: boolean, requested?: string) {
  const rows = db.prepare(`SELECT v.*, r.state round_state,
    EXISTS (SELECT 1 FROM approval_decisions d WHERE d.version_id = v.id AND d.revoked_at IS NULL) final_approval,
    (SELECT COUNT(*) FROM comments c WHERE c.version_id = v.id AND c.deleted_at IS NULL) comment_count
    FROM page_versions v LEFT JOIN review_rounds r ON r.version_id = v.id
    WHERE v.page_id = ? AND (? OR v.activated_at IS NOT NULL) ORDER BY v.number DESC`)
    .all(page.id, Number(owner)) as (Version & { round_state: RoundState | null; final_approval: number; comment_count: number })[]
  const versions = rows.map((row) => {
    const status = row.final_approval || row.legacy_approved_at || (!row.artifact_id && row.id === page.active_version_id && page.review_status === 'approved')
      ? 'approved' as const : !row.activated_at ? 'draft' as const : row.id !== page.active_version_id
        ? 'closed' as const : row.round_state === 'submitted' || page.review_status === 'changes_requested'
          ? 'changes_requested' as const : 'awaiting_review' as const
    return { id: row.id, number: row.number, name: row.name, author: row.author, createdAt: row.created_at,
      activatedAt: row.activated_at, summary: row.summary, status, available: Boolean(row.artifact_id),
      legacy: !row.artifact_id && Boolean(row.activated_at), legacyApprovedAt: row.legacy_approved_at,
      legacyApprovedBy: row.legacy_approved_by, commentCount: row.comment_count }
  })
  const version = versions.find(({ id }) => id === (requested ?? page.active_version_id))
  if (requested && !version) throw new ApiError(404, 'Review version not found.')
  const round = version && getRound(version.id)
  const readOnly = !round || version?.id !== page.active_version_id || Boolean(page.archived_at || page.cancelled_at)
    || (!owner && roundState(round) !== 'open')
  return { versions, version, readOnly, round: round && { id: round.id, number: round.number,
    state: roundState(round), dueAt: round.due_at, timeZone: round.timezone, sentAt: round.sent_at } }
}

export function currentReview(pageId: string, expectedVersion: string | undefined) {
  const page = requireReviewPage(pageId)
  assertPageWritable(page)
  if (!page.active_version_id) throw new ApiError(409, 'This landing page has no active review.')
  const version = getVersion(pageId, page.active_version_id)
  if (expectedVersion !== version.id && (expectedVersion || version.artifact_id)) {
    throw new ApiError(409, 'The review version changed. Reload the current review and try again.')
  }
  const round = getRound(version.id)
  if (!round) throw new ApiError(409, 'This version has no review round.')
  return { page, version, round }
}

export function assertRoundOpen(round: Round) {
  const state = roundState(round)
  if (state !== 'open') throw new ApiError(409, state === 'overdue' ? 'The review deadline has passed.' : 'This review round is closed or paused.')
}

export function auditReview(context: ReturnType<typeof currentReview>, actor: ReviewActor, action: string, targetId: string,
  details?: { before?: Record<string, string | number | boolean | null>; after?: Record<string, string | number | boolean | null> },
) {
  recordAudit({ ...actor, action, pageId: context.page.id, versionId: context.version.id, roundId: context.round.id, targetId, ...details })
}

export function createLegacyReview(pageId: string, author: string) {
  const at = timestamp()
  const id = insertVersion(pageId, { name: 'Imported preview', author, summary: '', artifactId: null }, at)
  db.prepare('UPDATE page_versions SET activated_at = ? WHERE id = ?').run(at, id)
  db.prepare(`INSERT INTO review_rounds (id,page_id,version_id,number,state,timezone,sent_at) VALUES (?,?,?,1,'open','UTC',?)`)
    .run(randomUUID(), pageId, id, at)
  db.prepare('UPDATE projects SET active_version_id = ? WHERE id = ?').run(id, pageId)
}

type CapturedArtifact = ReturnType<typeof captureRegisteredBuild>
type DraftInput = { name: string; summary: string; author: string; previewId?: string; copyVersionId?: string }

export function captureForPage(pageId: string, previewId: string, actor: ReviewActor) {
  try { return captureRegisteredBuild(previewId) }
  catch (error) {
    recordAudit({ ...actor, action: 'version.capture_failed', pageId, targetId: pageId })
    throw error
  }
}

export function storeDraft(pageId: string, fields: DraftInput, artifact: CapturedArtifact | null, actor: ReviewActor) {
  const at = timestamp()
  let artifactId: string | null = null
  if (artifact) {
    storeArtifact(artifact, at)
    artifactId = artifact.id
  } else if (fields.copyVersionId) {
    artifactId = getVersion(pageId, fields.copyVersionId).artifact_id
  }
  if (!artifactId) throw new ApiError(422, 'This version has no immutable build to use for a draft.')
  const id = insertVersion(pageId, { ...fields, artifactId }, at)
  recordAudit({ ...actor, action: 'version.created', pageId, versionId: id, targetId: id })
  return id
}

export function createDraft(pageId: string, fields: DraftInput, actor: ReviewActor, key?: string) {
  const page = requireReviewPage(pageId)
  assertPageWritable(page)
  const fingerprint = createHash('sha256').update(JSON.stringify(fields)).digest('hex')
  function replay() {
    if (!key) return
    const existing = db.prepare(`SELECT fingerprint,version_id FROM review_requests
      WHERE page_id = ? AND actor = ? AND operation = 'capture_version' AND request_key = ?`).get(pageId, actor.actor, key)
    if (!existing) return
    if (existing.fingerprint !== fingerprint) throw new ApiError(409, 'This request key was already used with different draft details.')
    return existing.version_id as string
  }
  const previous = replay()
  if (previous) return previous
  const artifact = fields.copyVersionId ? null : captureForPage(pageId, fields.previewId ?? page.preview_id, actor)
  return transaction(() => {
    assertPageWritable(requireReviewPage(pageId))
    const concurrent = replay()
    if (concurrent) return concurrent
    const id = storeDraft(pageId, fields, artifact, actor)
    if (key) db.prepare("INSERT INTO review_requests VALUES (?,?,?,'capture_version',?,?,?)")
      .run(pageId, id, actor.actor, key, fingerprint, JSON.stringify({ id }))
    return id
  })
}

export function activateVersion(pageId: string, id: string, expectedActive: string | null, actor: ReviewActor,
  options: { dueAt?: string | null; timeZone?: string; overrideReason?: string } = {},
) {
  const page = requireReviewPage(pageId)
  assertPageWritable(page)
  const version = getVersion(pageId, id)
  if (page.active_version_id === id && version.activated_at) return
  if (page.active_version_id !== expectedActive || version.activated_at) {
    throw new ApiError(409, 'The active version changed. Reload before activating a draft.')
  }
  if (!version.artifact_id) throw new ApiError(409, 'Only a complete build can be activated.')
  const previous = page.active_version_id ? getRound(page.active_version_id) : undefined
  const highest = db.prepare('SELECT COALESCE(MAX(number),0) AS number FROM review_rounds WHERE page_id = ?').get(pageId)!.number as number
  if (page.revision_limit !== null && highest >= page.revision_limit + 1 && !options.overrideReason) {
    throw new ApiError(409, 'The revision limit was reached. Enter a reason to authorize another round.')
  }
  const at = timestamp()
  const idRound = randomUUID()
  if (previous && ['open', 'paused'].includes(previous.state)) db.prepare("UPDATE review_rounds SET state = 'closed' WHERE id = ?").run(previous.id)
  db.prepare('UPDATE page_versions SET activated_at = ?, reviewed_at = ? WHERE id = ?').run(at, at, id)
  db.prepare(`INSERT INTO review_rounds (id,page_id,version_id,number,state,due_at,timezone,sent_at)
    VALUES (?,?,?,?,'open',?,?,?)`).run(idRound, pageId, id, highest + 1, options.dueAt ?? null, options.timeZone ?? 'UTC', at)
  if (previous) db.prepare(`INSERT INTO version_feedback (page_id,version_id,comment_id,carried_at)
    SELECT c.project_id, ?, c.id, ? FROM comments c
    WHERE c.project_id = ? AND c.deleted_at IS NULL
      AND ((c.version_id = ? AND c.status = 'open') OR EXISTS (SELECT 1 FROM version_feedback vf WHERE vf.version_id = ? AND vf.comment_id = c.id AND vf.status = 'open'))`)
    .run(id, at, pageId, previous.version_id, previous.version_id)
  db.prepare(`UPDATE projects SET active_version_id = ?, review_status = 'awaiting_review', approved_at = NULL, approved_by = NULL WHERE id = ?`)
    .run(id, pageId)
  recordAudit({ ...actor, action: 'version.activated', pageId, versionId: id, roundId: idRound, targetId: id,
    before: { versionId: expectedActive }, after: { ...(options.overrideReason && { overrideReason: options.overrideReason }), dueAt: options.dueAt ?? null } })
}

export function feedbackCounts(pageId: string, versionId: string) {
  const row = db.prepare(`SELECT COALESCE(SUM(mandatory),0) mandatory, COUNT(*) - COALESCE(SUM(mandatory),0) optional
    FROM comments c WHERE c.project_id = ? AND c.deleted_at IS NULL
    AND ((c.version_id = ? AND c.status = 'open') OR EXISTS (SELECT 1 FROM version_feedback f WHERE f.version_id = ? AND f.comment_id = c.id AND f.status = 'open'))`)
    .get(pageId, versionId, versionId)!
  return { mandatoryOpen: Number(row.mandatory), optionalOpen: Number(row.optional) }
}

export function hasResolvedRequests(pageId: string, versionNumber: number) {
  return Boolean(db.prepare(`SELECT 1 FROM comments c JOIN page_versions original ON original.id = c.version_id
    WHERE c.project_id = ? AND c.deleted_at IS NULL AND c.requests_change = 1 AND original.number <= ?
      AND original.activated_at IS NOT NULL AND (c.status = 'resolved' OR EXISTS (
        SELECT 1 FROM version_feedback f JOIN page_versions reviewed ON reviewed.id = f.version_id
        WHERE f.comment_id = c.id AND f.status = 'resolved' AND reviewed.number <= ? AND reviewed.activated_at IS NOT NULL
      )) LIMIT 1`).get(pageId, versionNumber, versionNumber))
}

export function idempotent<T>(context: ReturnType<typeof currentReview>, actor: ReviewActor, operation: string,
  key: string | undefined, input: unknown, work: () => T,
) {
  if (!key) return work()
  const { page, version } = context
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex')
  const existing = replayReviewRequest<T>(page.id, version.id, actor, operation, key, input)
  if (existing !== undefined) return existing
  const result = work()
  db.prepare('INSERT INTO review_requests VALUES (?,?,?,?,?,?,?)')
    .run(page.id, version.id, actor.actor, operation, key, fingerprint, JSON.stringify(result))
  return result
}

export function replayReviewRequest<T>(pageId: string, versionId: string, actor: ReviewActor, operation: string,
  key: string, input: unknown,
) {
  const existing = db.prepare(`SELECT r.version_id, r.fingerprint, r.result FROM review_requests r
    JOIN projects p ON p.id = r.page_id WHERE r.page_id = ? AND p.deleted_at IS NULL
      AND r.actor = ? AND r.operation = ? AND r.request_key = ?`).get(pageId, actor.actor, operation, key)
  if (existing) {
    const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex')
    if (existing.version_id !== versionId || existing.fingerprint !== fingerprint) throw new ApiError(409, 'This request key was already used with different data.')
    return JSON.parse(existing.result as string) as T
  }
}

export function submitRound(context: ReturnType<typeof currentReview>, actor: ReviewActor) {
  assertRoundOpen(context.round)
  const { page, round } = context
  if (!db.prepare(`SELECT 1 FROM comments WHERE version_id = ? AND requests_change = 1 AND status = 'open' AND deleted_at IS NULL LIMIT 1`)
    .get(context.version.id)) throw new ApiError(409, 'Add an open change request before submitting this round.')
  db.prepare("UPDATE review_rounds SET state = 'submitted', submitted_at = COALESCE(submitted_at, ?) WHERE id = ?").run(timestamp(), round.id)
  const newCount = context.version.artifact_id || page.review_status !== 'changes_requested' ? 1 : 0
  db.prepare("UPDATE projects SET review_status = 'changes_requested', revision_count = revision_count + ? WHERE id = ?").run(newCount, page.id)
  auditReview(context, actor, 'round.submitted', round.id, { before: { state: round.state }, after: { state: 'submitted' } })
  return { submitted: true }
}

export function updateRound(pageId: string, versionId: string, actor: ReviewActor,
  input: { action: 'pause' | 'resume' | 'deadline'; reason: string; dueAt?: string | null; timeZone?: string },
) {
  return transaction(() => {
    const context = currentReview(pageId, versionId)
    const { round } = context
    if (!['open', 'paused'].includes(round.state)) throw new ApiError(409, 'This round has already closed. Activate a new version to re-open review.')
    const state = input.action === 'pause' ? 'paused' : input.action === 'resume' ? 'open' : round.state
    const dueAt = input.dueAt === undefined ? round.due_at : input.dueAt
    const timeZone = input.timeZone ?? round.timezone
    if (input.action === 'resume' && dueAt && Date.parse(dueAt) <= Date.now()) throw new ApiError(409, 'Extend the deadline before resuming review.')
    db.prepare('UPDATE review_rounds SET state = ?, due_at = ?, timezone = ? WHERE id = ?').run(state, dueAt, timeZone, round.id)
    auditReview(context, actor, 'round.' + input.action, round.id, { before: { state: round.state, dueAt: round.due_at },
      after: { state, dueAt, timeZone, reason: input.reason } })
  })
}

export function markDeployment(pageId: string, versionId: string, actor: ReviewActor) {
  return transaction(() => {
    const context = currentReview(pageId, versionId)
    if (!context.version.artifact_id || !approveLabel(context.version)) throw new ApiError(409, 'Record publication only for the active, approved build.')
    if (context.page.deployed_version_id === versionId) return
    db.prepare('UPDATE projects SET deployed_version_id = ? WHERE id = ?').run(versionId, pageId)
    auditReview(context, actor, 'version.deployment_recorded', versionId, { before: { versionId: context.page.deployed_version_id } })
  })
}

export function createChangeRequest(context: ReturnType<typeof currentReview>, actor: ReviewActor, author: string, body: string) {
  const { page } = context
  if (!page.deployed_version_id) throw new ApiError(409, 'This landing page has no recorded published version.')
  const at = timestamp()
  const id = randomUUID()
  const baseline = getVersion(page.id, page.deployed_version_id)
  const draftId = storeDraft(page.id, { name: 'Post-launch change', summary: '', author, copyVersionId: baseline.id }, null, actor)
  db.prepare('INSERT INTO page_change_requests VALUES (?,?,?,?,?,?,?)').run(id, page.id, baseline.id, draftId, body, author, at)
  auditReview(context, actor, 'change_request.created', id, { after: { draftVersionId: draftId, deployedVersionId: baseline.id } })
  return { id, draftVersionId: draftId }
}
