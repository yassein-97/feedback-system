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

export async function requireReviewPage(id: string) {
  const row = (await db.prepare(`SELECT p.*, f.cancelled_at, f.client_name FROM projects p JOIN portfolios f ON f.id = p.portfolio_id
    WHERE p.id = ? AND p.deleted_at IS NULL`).get(id)) as Page | undefined
  if (!row) throw new ApiError(404, 'Landing page not found.')
  return row
}

export function assertPageWritable(page: Page) {
  if (page.archived_at || page.cancelled_at) throw new ApiError(409, 'This landing page is archived or cancelled.')
}

async function insertVersion(pageId: string, fields: { name: string; author: string; summary: string; artifactId: string | null }, at: string) {
  const next = (await db.prepare('SELECT COALESCE(MAX(number),0)+1 AS number FROM page_versions WHERE page_id = ?').get(pageId))!.number as number
  const id = randomUUID()
  await db.prepare(`INSERT INTO page_versions (id,page_id,number,name,author,created_at,summary,artifact_id) VALUES (?,?,?,?,?,?,?,?)`)
    .run(id, pageId, next, fields.name, fields.author, at, fields.summary, fields.artifactId)
  return id
}

export async function getVersion(pageId: string, versionId: string) {
  const version = (await db.prepare('SELECT * FROM page_versions WHERE page_id = ? AND id = ?').get(pageId, versionId)) as Version | undefined
  if (!version) throw new ApiError(404, 'Review version not found.')
  return version
}

export async function getRound(versionId: string) {
  return (await db.prepare('SELECT * FROM review_rounds WHERE version_id = ?').get(versionId)) as Round | undefined
}

export function roundState(round: Round) {
  return (round.state === 'open' || round.state === 'paused') && round.due_at && Date.parse(round.due_at) <= Date.now()
    ? 'overdue' as const : round.state
}

async function approveLabel(version: Version) {
  return Boolean(await db.prepare('SELECT 1 FROM approval_decisions WHERE version_id = ? AND revoked_at IS NULL').get(version.id))
}

export async function reviewVersions(page: Page, owner: boolean, requested?: string) {
  const rows = (await db.prepare(`SELECT v.*, r.state round_state,
    EXISTS (SELECT 1 FROM approval_decisions d WHERE d.version_id = v.id AND d.revoked_at IS NULL) final_approval,
    (SELECT COUNT(*) FROM comments c WHERE c.version_id = v.id AND c.deleted_at IS NULL) comment_count
    FROM page_versions v LEFT JOIN review_rounds r ON r.version_id = v.id
    WHERE v.page_id = ? AND (? OR v.activated_at IS NOT NULL) ORDER BY v.number DESC`)
    .all(page.id, Number(owner))) as (Version & { round_state: RoundState | null; final_approval: number; comment_count: number })[]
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
  const round = version && await getRound(version.id)
  const readOnly = !round || version?.id !== page.active_version_id || Boolean(page.archived_at || page.cancelled_at)
    || (!owner && roundState(round) !== 'open')
  return { versions, version, readOnly, round: round && { id: round.id, number: round.number,
    state: roundState(round), dueAt: round.due_at, timeZone: round.timezone, sentAt: round.sent_at } }
}

export async function currentReview(pageId: string, expectedVersion: string | undefined) {
  const page = await requireReviewPage(pageId)
  assertPageWritable(page)
  if (!page.active_version_id) throw new ApiError(409, 'This landing page has no active review.')
  const version = await getVersion(pageId, page.active_version_id)
  if (expectedVersion !== version.id && (expectedVersion || version.artifact_id)) {
    throw new ApiError(409, 'The review version changed. Reload the current review and try again.')
  }
  const round = await getRound(version.id)
  if (!round) throw new ApiError(409, 'This version has no review round.')
  return { page, version, round }
}

export function assertRoundOpen(round: Round) {
  const state = roundState(round)
  if (state !== 'open') throw new ApiError(409, state === 'overdue' ? 'The review deadline has passed.' : 'This review round is closed or paused.')
}

export async function auditReview(context: Awaited<ReturnType<typeof currentReview>>, actor: ReviewActor, action: string, targetId: string,
  details?: { before?: Record<string, string | number | boolean | null>; after?: Record<string, string | number | boolean | null> },
) {
  await recordAudit({ ...actor, action, pageId: context.page.id, versionId: context.version.id, roundId: context.round.id, targetId, ...details })
}

export async function createLegacyReview(pageId: string, author: string) {
  const at = timestamp()
  const id = await insertVersion(pageId, { name: 'Imported preview', author, summary: '', artifactId: null }, at)
  await db.prepare('UPDATE page_versions SET activated_at = ? WHERE id = ?').run(at, id)
  await db.prepare(`INSERT INTO review_rounds (id,page_id,version_id,number,state,timezone,sent_at) VALUES (?,?,?,1,'open','UTC',?)`)
    .run(randomUUID(), pageId, id, at)
  await db.prepare('UPDATE projects SET active_version_id = ? WHERE id = ?').run(id, pageId)
}

type CapturedArtifact = ReturnType<typeof captureRegisteredBuild>
type DraftInput = { name: string; summary: string; author: string; previewId?: string; copyVersionId?: string }

export async function captureForPage(pageId: string, previewId: string, actor: ReviewActor) {
  try { return captureRegisteredBuild(previewId) }
  catch (error) {
    await recordAudit({ ...actor, action: 'version.capture_failed', pageId, targetId: pageId })
    throw error
  }
}

export async function storeDraft(pageId: string, fields: DraftInput, artifact: CapturedArtifact | null, actor: ReviewActor) {
  const at = timestamp()
  let artifactId: string | null = null
  if (artifact) {
    await storeArtifact(artifact, at)
    artifactId = artifact.id
  } else if (fields.copyVersionId) {
    artifactId = (await getVersion(pageId, fields.copyVersionId)).artifact_id
  }
  if (!artifactId) throw new ApiError(422, 'This version has no immutable build to use for a draft.')
  const id = await insertVersion(pageId, { ...fields, artifactId }, at)
  await recordAudit({ ...actor, action: 'version.created', pageId, versionId: id, targetId: id })
  return id
}

export async function createDraft(pageId: string, fields: DraftInput, actor: ReviewActor, key?: string) {
  const page = await requireReviewPage(pageId)
  assertPageWritable(page)
  const fingerprint = createHash('sha256').update(JSON.stringify(fields)).digest('hex')
  async function replay() {
    if (!key) return
    const existing = await db.prepare(`SELECT fingerprint,version_id FROM review_requests
      WHERE page_id = ? AND actor = ? AND operation = 'capture_version' AND request_key = ?`).get(pageId, actor.actor, key)
    if (!existing) return
    if (existing.fingerprint !== fingerprint) throw new ApiError(409, 'This request key was already used with different draft details.')
    return existing.version_id as string
  }
  const previous = await replay()
  if (previous) return previous
  const artifact = fields.copyVersionId ? null : await captureForPage(pageId, fields.previewId ?? page.preview_id, actor)
  return transaction(async () => {
    assertPageWritable(await requireReviewPage(pageId))
    const concurrent = await replay()
    if (concurrent) return concurrent
    const id = await storeDraft(pageId, fields, artifact, actor)
    if (key) await db.prepare("INSERT INTO review_requests VALUES (?,?,?,'capture_version',?,?,?)")
      .run(pageId, id, actor.actor, key, fingerprint, JSON.stringify({ id }))
    return id
  })
}

export async function activateVersion(pageId: string, id: string, expectedActive: string | null, actor: ReviewActor,
  options: { dueAt?: string | null; timeZone?: string; overrideReason?: string } = {},
) {
  const page = await requireReviewPage(pageId)
  assertPageWritable(page)
  const version = await getVersion(pageId, id)
  if (page.active_version_id === id && version.activated_at) return
  if (page.active_version_id !== expectedActive || version.activated_at) {
    throw new ApiError(409, 'The active version changed. Reload before activating a draft.')
  }
  if (!version.artifact_id) throw new ApiError(409, 'Only a complete build can be activated.')
  const previous = page.active_version_id ? await getRound(page.active_version_id) : undefined
  const highest = (await db.prepare('SELECT COALESCE(MAX(number),0) AS number FROM review_rounds WHERE page_id = ?').get(pageId))!.number as number
  if (page.revision_limit !== null && highest >= page.revision_limit + 1 && !options.overrideReason) {
    throw new ApiError(409, 'The revision limit was reached. Enter a reason to authorize another round.')
  }
  const at = timestamp()
  const idRound = randomUUID()
  if (previous && ['open', 'paused'].includes(previous.state)) await db.prepare("UPDATE review_rounds SET state = 'closed' WHERE id = ?").run(previous.id)
  await db.prepare('UPDATE page_versions SET activated_at = ?, reviewed_at = ? WHERE id = ?').run(at, at, id)
  await db.prepare(`INSERT INTO review_rounds (id,page_id,version_id,number,state,due_at,timezone,sent_at)
    VALUES (?,?,?,?,'open',?,?,?)`).run(idRound, pageId, id, highest + 1, options.dueAt ?? null, options.timeZone ?? 'UTC', at)
  if (previous) await db.prepare(`INSERT INTO version_feedback (page_id,version_id,comment_id,carried_at)
    SELECT c.project_id, ?, c.id, ? FROM comments c
    WHERE c.project_id = ? AND c.deleted_at IS NULL
      AND ((c.version_id = ? AND c.status = 'open') OR EXISTS (SELECT 1 FROM version_feedback vf WHERE vf.version_id = ? AND vf.comment_id = c.id AND vf.status = 'open'))`)
    .run(id, at, pageId, previous.version_id, previous.version_id)
  await db.prepare(`UPDATE projects SET active_version_id = ?, review_status = 'awaiting_review', approved_at = NULL, approved_by = NULL WHERE id = ?`)
    .run(id, pageId)
  await recordAudit({ ...actor, action: 'version.activated', pageId, versionId: id, roundId: idRound, targetId: id,
    before: { versionId: expectedActive }, after: { ...(options.overrideReason && { overrideReason: options.overrideReason }), dueAt: options.dueAt ?? null } })
}

export async function feedbackCounts(pageId: string, versionId: string) {
  const row = (await db.prepare(`SELECT COALESCE(SUM(mandatory),0) mandatory, COUNT(*) - COALESCE(SUM(mandatory),0) optional
    FROM comments c WHERE c.project_id = ? AND c.deleted_at IS NULL
    AND ((c.version_id = ? AND c.status = 'open') OR EXISTS (SELECT 1 FROM version_feedback f WHERE f.version_id = ? AND f.comment_id = c.id AND f.status = 'open'))`)
    .get(pageId, versionId, versionId))!
  return { mandatoryOpen: Number(row.mandatory), optionalOpen: Number(row.optional) }
}

export async function hasResolvedRequests(pageId: string, versionNumber: number) {
  return Boolean(await db.prepare(`SELECT 1 FROM comments c JOIN page_versions original ON original.id = c.version_id
    WHERE c.project_id = ? AND c.deleted_at IS NULL AND c.requests_change = 1 AND original.number <= ?
      AND original.activated_at IS NOT NULL AND (c.status = 'resolved' OR EXISTS (
        SELECT 1 FROM version_feedback f JOIN page_versions reviewed ON reviewed.id = f.version_id
        WHERE f.comment_id = c.id AND f.status = 'resolved' AND reviewed.number <= ? AND reviewed.activated_at IS NOT NULL
      )) LIMIT 1`).get(pageId, versionNumber, versionNumber))
}

export async function idempotent<T>(context: Awaited<ReturnType<typeof currentReview>>, actor: ReviewActor, operation: string,
  key: string | undefined, input: unknown, work: () => T | Promise<T>,
) {
  if (!key) return work()
  const { page, version } = context
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex')
  const existing = await replayReviewRequest<T>(page.id, version.id, actor, operation, key, input)
  if (existing !== undefined) return existing
  const result = await work()
  await db.prepare('INSERT INTO review_requests VALUES (?,?,?,?,?,?,?)')
    .run(page.id, version.id, actor.actor, operation, key, fingerprint, JSON.stringify(result))
  return result
}

export async function replayReviewRequest<T>(pageId: string, versionId: string, actor: ReviewActor, operation: string,
  key: string, input: unknown,
) {
  const existing = await db.prepare(`SELECT r.version_id, r.fingerprint, r.result FROM review_requests r
    JOIN projects p ON p.id = r.page_id WHERE r.page_id = ? AND p.deleted_at IS NULL
      AND r.actor = ? AND r.operation = ? AND r.request_key = ?`).get(pageId, actor.actor, operation, key)
  if (existing) {
    const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex')
    if (existing.version_id !== versionId || existing.fingerprint !== fingerprint) throw new ApiError(409, 'This request key was already used with different data.')
    return JSON.parse(existing.result as string) as T
  }
}

export async function submitRound(context: Awaited<ReturnType<typeof currentReview>>, actor: ReviewActor) {
  assertRoundOpen(context.round)
  const { page, round } = context
  if (!await db.prepare(`SELECT 1 FROM comments WHERE version_id = ? AND requests_change = 1 AND status = 'open' AND deleted_at IS NULL LIMIT 1`)
    .get(context.version.id)) throw new ApiError(409, 'Add an open change request before submitting this round.')
  await db.prepare("UPDATE review_rounds SET state = 'submitted', submitted_at = COALESCE(submitted_at, ?) WHERE id = ?").run(timestamp(), round.id)
  const newCount = context.version.artifact_id || page.review_status !== 'changes_requested' ? 1 : 0
  await db.prepare("UPDATE projects SET review_status = 'changes_requested', revision_count = revision_count + ? WHERE id = ?").run(newCount, page.id)
  await auditReview(context, actor, 'round.submitted', round.id, { before: { state: round.state }, after: { state: 'submitted' } })
  return { submitted: true }
}

export function updateRound(pageId: string, versionId: string, actor: ReviewActor,
  input: { action: 'pause' | 'resume' | 'deadline'; reason: string; dueAt?: string | null; timeZone?: string },
) {
  return transaction(async () => {
    const context = await currentReview(pageId, versionId)
    const { round } = context
    if (!['open', 'paused'].includes(round.state)) throw new ApiError(409, 'This round has already closed. Activate a new version to re-open review.')
    const state = input.action === 'pause' ? 'paused' : input.action === 'resume' ? 'open' : round.state
    const dueAt = input.dueAt === undefined ? round.due_at : input.dueAt
    const timeZone = input.timeZone ?? round.timezone
    if (input.action === 'resume' && dueAt && Date.parse(dueAt) <= Date.now()) throw new ApiError(409, 'Extend the deadline before resuming review.')
    await db.prepare('UPDATE review_rounds SET state = ?, due_at = ?, timezone = ? WHERE id = ?').run(state, dueAt, timeZone, round.id)
    await auditReview(context, actor, 'round.' + input.action, round.id, { before: { state: round.state, dueAt: round.due_at },
      after: { state, dueAt, timeZone, reason: input.reason } })
  })
}

export function markDeployment(pageId: string, versionId: string, actor: ReviewActor) {
  return transaction(async () => {
    const context = await currentReview(pageId, versionId)
    if (!context.version.artifact_id || !await approveLabel(context.version)) throw new ApiError(409, 'Record publication only for the active, approved build.')
    if (context.page.deployed_version_id === versionId) return
    await db.prepare('UPDATE projects SET deployed_version_id = ? WHERE id = ?').run(versionId, pageId)
    await auditReview(context, actor, 'version.deployment_recorded', versionId, { before: { versionId: context.page.deployed_version_id } })
  })
}

export async function createChangeRequest(context: Awaited<ReturnType<typeof currentReview>>, actor: ReviewActor, author: string, body: string) {
  const { page } = context
  if (!page.deployed_version_id) throw new ApiError(409, 'This landing page has no recorded published version.')
  const at = timestamp()
  const id = randomUUID()
  const baseline = await getVersion(page.id, page.deployed_version_id)
  const draftId = await storeDraft(page.id, { name: 'Post-launch change', summary: '', author, copyVersionId: baseline.id }, null, actor)
  await db.prepare('INSERT INTO page_change_requests VALUES (?,?,?,?,?,?,?)').run(id, page.id, baseline.id, draftId, body, author, at)
  await auditReview(context, actor, 'change_request.created', id, { after: { draftVersionId: draftId, deployedVersionId: baseline.id } })
  return { id, draftVersionId: draftId }
}
