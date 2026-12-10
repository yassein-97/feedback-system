import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import type { Anchor, Message, Preview, Project, Status, Thread } from '../shared/review.ts'
import type { Attachment } from '../shared/attachments.ts'
import { attachmentLimits } from '../shared/attachments.ts'
import type { UploadedAttachment } from './attachments.ts'
import type { GoogleGuest } from './google-identity.ts'
import { ownerName, storage } from './config.ts'
import { ApiError } from './http.ts'
import type { ClientActivity, ReviewStatus, Workflow } from '../shared/workflow.ts'
import type { ReviewContext } from '../shared/review.ts'
import { assertRoundOpen, auditReview, createLegacyReview, currentReview, feedbackCounts, getRound, idempotent, replayReviewRequest, roundState } from './review-versions.ts'
import type { ReviewActor } from './review-versions.ts'

mkdirSync(storage, { recursive: true })
export const db = new DatabaseSync(join(storage, 'margin.sqlite'), {
  enableForeignKeyConstraints: true,
  timeout: 5000,
})
db.exec('PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY) STRICT;')

export function transaction<T>(work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

const migrations = new URL('./migrations/', import.meta.url)
for (const name of readdirSync(migrations).filter((file) => file.endsWith('.sql')).sort()) {
  transaction(() => {
    if (db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(name)) return
    db.exec(readFileSync(new URL(name, migrations), 'utf8'))
    db.prepare('INSERT INTO migrations VALUES (?)').run(name)
  })
}

export function registerPreviews(previews: Preview[]) {
  const upsert = db.prepare(
    'INSERT INTO previews (id, name) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name',
  )
  transaction(() => {
    for (const preview of previews) upsert.run(preview.id, preview.name)
  })
}

type WorkflowRow = { review_status: ReviewStatus; revision_count: number; approved_at: string | null; approved_by: string | null }
type ProjectRow = WorkflowRow & {
  id: string; name: string; created_at: string; preview_id: string
  portfolio_id: string; archived_at: string | null; active_version_id: string | null
  preview_name: string; source_url: string | null; active_share: number; comment_count: number
  open_comment_count: number; has_thumbnail: number
}

function workflowFrom(row: WorkflowRow): Workflow {
  return { status: row.review_status, hasRevisions: row.revision_count > 0, approvedAt: row.approved_at, approvedBy: row.approved_by }
}

export function projectWorkflow(id: string) {
  const row = db.prepare(`SELECT review_status, revision_count, approved_at, approved_by FROM projects
    WHERE id = ? AND deleted_at IS NULL`).get(id)
  return row && workflowFrom(row as WorkflowRow)
}

const projectQuery = `
  SELECT p.*, v.name AS preview_name, v.source_url,
    (v.thumbnail IS NOT NULL OR EXISTS (SELECT 1 FROM page_versions pv JOIN artifact_thumbnails t
      ON t.artifact_id = pv.artifact_id WHERE pv.id = p.active_version_id)) AS has_thumbnail,
    EXISTS(SELECT 1 FROM share_links WHERE project_id = p.id AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > unixepoch('subsec') * 1000)) AS active_share,
    (SELECT COUNT(*) FROM comments c WHERE c.project_id = p.id AND c.deleted_at IS NULL
      AND (c.version_id = p.active_version_id OR EXISTS (SELECT 1 FROM version_feedback f WHERE f.comment_id = c.id AND f.version_id = p.active_version_id))) AS comment_count,
    (SELECT COUNT(*) FROM comments c WHERE c.project_id = p.id AND c.deleted_at IS NULL
      AND ((c.version_id = p.active_version_id AND c.status = 'open') OR EXISTS (SELECT 1 FROM version_feedback f WHERE f.comment_id = c.id AND f.version_id = p.active_version_id AND f.status = 'open'))) AS open_comment_count
  FROM projects p JOIN previews v ON v.id = p.preview_id
  WHERE p.deleted_at IS NULL
`

function projectFrom(row: ProjectRow): Project {
  return {
    id: row.id, name: row.name, createdAt: row.created_at, activeShare: Boolean(row.active_share),
    portfolioId: row.portfolio_id, archivedAt: row.archived_at, activeVersionId: row.active_version_id,
    commentCount: row.comment_count, openCommentCount: row.open_comment_count,
    workflow: workflowFrom(row),
    ...(row.has_thumbnail ? { thumbnailUrl: '/api/projects/' + row.id + '/thumbnail' } : {}),
    preview: {
      id: row.preview_id, name: row.preview_name, path: '/previews/' + row.preview_id + '/',
      ...(row.source_url && { sourceUrl: row.source_url }),
    },
  }
}

export function listProjects() {
  return (db.prepare(projectQuery + ' ORDER BY p.created_at DESC, p.id').all() as ProjectRow[]).map(projectFrom)
}

export function findProject(id: string) {
  const row = db.prepare(projectQuery + ' AND p.id = ?').get(id) as ProjectRow | undefined
  return row && projectFrom(row)
}

export function renameProject(id: string, name: string) {
  const result = db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(name, id)
  return result.changes ? findProject(id) : undefined
}

export function createProject(name: string, previewId: string, portfolioId?: string) {
  const id = randomUUID()
  const result = db.prepare(`
    INSERT INTO projects (id, name, preview_id, created_at, portfolio_id)
    SELECT ?, ?, ?, ?, ? WHERE ? IS NULL OR EXISTS (
      SELECT 1 FROM portfolios WHERE id = ? AND cancelled_at IS NULL
    )
  `).run(id, name, previewId, new Date().toISOString(), portfolioId ?? null, portfolioId ?? null, portfolioId ?? null)
  if (!result.changes) throw new ApiError(409, 'The project is unavailable or has been cancelled.')
  return findProject(id)!
}

export type ImportedPreview = {
  id: string; name: string; url: string; html: string; sourceHtml: string; thumbnail: Uint8Array | null
}

export function insertImportedPage(name: string, preview: ImportedPreview, portfolioId?: string) {
  db.prepare('INSERT INTO previews (id, name, source_url, snapshot_html, source_html, thumbnail) VALUES (?, ?, ?, ?, ?, ?)')
    .run(preview.id, preview.name, preview.url, preview.html, preview.sourceHtml, preview.thumbnail)
  const project = createProject(name, preview.id, portfolioId)
  createLegacyReview(project.id, 'Workspace owner')
  if (portfolioId) db.prepare(`UPDATE portfolios SET project_type = 'multiple'
    WHERE id = ? AND project_type = 'single' AND (
      SELECT COUNT(*) FROM projects WHERE portfolio_id = ? AND deleted_at IS NULL
    ) > 1`).run(portfolioId, portfolioId)
  return findProject(project.id)!
}

export function findProjectThumbnail(id: string) {
  return db.prepare(`
    SELECT COALESCE(t.content, v.thumbnail) AS thumbnail FROM projects p JOIN previews v ON v.id = p.preview_id
    LEFT JOIN page_versions pv ON pv.id = p.active_version_id
    LEFT JOIN artifact_thumbnails t ON t.artifact_id = pv.artifact_id WHERE p.id = ? AND p.deleted_at IS NULL
  `).get(id)?.thumbnail as Uint8Array | null | undefined
}

export function findSnapshot(id: string) {
  return db.prepare('SELECT source_url, snapshot_html FROM previews WHERE id = ? AND snapshot_html IS NOT NULL')
    .get(id) as { source_url: string; snapshot_html: string } | undefined
}

export function findSnapshotWithSource(id: string) {
  return db.prepare('SELECT source_url, snapshot_html, source_html FROM previews WHERE id = ? AND snapshot_html IS NOT NULL')
    .get(id) as { source_url: string; snapshot_html: string; source_html: string | null } | undefined
}

export function findPreviewSource(id: string) {
  return db.prepare('SELECT source_url, source_html FROM previews WHERE id = ? AND source_url IS NOT NULL')
    .get(id) as { source_url: string; source_html: string | null } | undefined
}

export type ReviewViewer = { role: 'owner' | 'guest'; guestHash: string | null; google?: GoogleGuest }

export function reviewClientName(clientName: string | null) {
  return clientName?.trim() || 'Client reviewer'
}

export function reviewAuthor(viewer: ReviewViewer, clientName: string | null) {
  return viewer.role === 'owner' ? ownerName : viewer.google?.display_name ?? reviewClientName(clientName)
}

export function viewerActor(viewer: ReviewViewer) {
  return { role: viewer.role, actor: viewer.role === 'owner' ? 'workspace-owner'
    : viewer.google ? 'verified-' + viewer.google.subject_hash : 'guest-' + (viewer.guestHash ?? 'unknown') }
}
type Authorship = { is_owner: number; guest_hash: string | null; google_hash: string | null }
type MessageRow = Authorship & {
  id: string; author: string; body: string; created_at: string; edited_at: string | null
}
type CommentRow = MessageRow & {
  status: Status; requests_change: number; element_id: string | null; x: number; y: number
  version_id: string; round_id: string; context_json: string | null; anchor_json: string | null
  current_anchor: string | null; current_status: Status | null; correction_for: string | null
  current_anchor_context: string | null
  scope: 'in_scope' | 'out_of_scope' | 'clarification' | null; mandatory: number;
}
type ReplyRow = MessageRow & { comment_id: string }

function messagePermissions(row: Authorship, viewer: ReviewViewer) {
  const owner = viewer.role === 'owner'
  const guestOwns = row.google_hash ? viewer.google?.subject_hash === row.google_hash
    : Boolean(viewer.guestHash && viewer.guestHash === row.guest_hash)
  const canEdit = owner ? Boolean(row.is_owner) : guestOwns
  return { canEdit, canDelete: owner || canEdit }
}

function messageFrom(row: MessageRow, viewer: ReviewViewer): Message {
  return {
    id: row.id, author: row.author, owner: Boolean(row.is_owner), google: Boolean(row.google_hash), body: row.body,
    createdAt: row.created_at, editedAt: row.edited_at, ...messagePermissions(row, viewer),
  }
}

export function listThreads(projectId: string, viewer: ReviewViewer, selectedVersion?: string, readOnly = false): Thread[] {
  const active = db.prepare('SELECT active_version_id FROM projects WHERE id = ?').get(projectId)?.active_version_id as string | undefined
  const versionId = selectedVersion ?? active
  if (!versionId) return []
  const currentRound = viewer.role === 'guest' && active ? getRound(active) : undefined
  const acceptingCorrections = Boolean(currentRound && roundState(currentRound) === 'open')
  const comments = db.prepare(`SELECT c.*,
    CASE WHEN c.version_id = ? THEN c.reattached_anchor_json ELSE f.anchor_json END AS current_anchor,
    CASE WHEN c.version_id = ? THEN c.reattached_context_json ELSE f.anchor_context_json END AS current_anchor_context,
    f.status AS current_status,
    COALESCE(f.scope, c.scope) AS scope FROM comments c
    LEFT JOIN version_feedback f ON f.comment_id = c.id AND f.version_id = ?
    WHERE c.project_id = ? AND c.deleted_at IS NULL AND (c.version_id = ? OR f.comment_id IS NOT NULL) ORDER BY c.number`)
    .all(versionId, versionId, versionId, projectId, versionId) as CommentRow[]
  const replies = db.prepare(`
    SELECT r.* FROM replies r JOIN comments c ON c.id = r.comment_id
    WHERE c.project_id = ? AND c.version_id = ? AND r.deleted_at IS NULL ORDER BY r.created_at, r.rowid
  `).all(projectId, versionId) as ReplyRow[]
  const grouped = new Map<string, Message[]>()
  for (const reply of replies) {
    const messages = grouped.get(reply.comment_id) ?? []
    messages.push({ ...messageFrom(reply, viewer), ...(readOnly && { canEdit: false, canDelete: false }) })
    grouped.set(reply.comment_id, messages)
  }
  const attachments = db.prepare(`
    SELECT a.id, a.name, a.media_type AS type, length(a.content) AS bytes, a.comment_id
    FROM comment_attachments a JOIN comments c ON c.id = a.comment_id
    WHERE c.project_id = ? AND a.deleted_at IS NULL AND c.deleted_at IS NULL AND (c.version_id = ? OR EXISTS (
      SELECT 1 FROM version_feedback f WHERE f.comment_id = c.id AND f.version_id = ?
    )) ORDER BY a.rowid
  `).all(projectId, versionId, versionId) as (Attachment & { comment_id: string })[]
  const files = new Map<string, Attachment[]>()
  for (const { comment_id, ...attachment } of attachments) {
    const items = files.get(comment_id) ?? []
    items.push(attachment)
    files.set(comment_id, items)
  }
  return comments.map((row, index) => {
    const message = messageFrom(row, viewer)
    const carried = row.version_id !== versionId
    const locked = readOnly || carried
    const originalAnchor = row.anchor_json ? JSON.parse(row.anchor_json) as Anchor : row.element_id
      ? { elementId: row.element_id, x: row.x, y: row.y } : null
    return { ...message, ...(locked && { canEdit: false, canDelete: false }), number: index + 1,
      status: row.current_status ?? row.status, requestsChange: Boolean(row.requests_change), mandatory: Boolean(row.mandatory),
      originVersionId: row.version_id, carried, reattached: Boolean(row.current_anchor), correctionFor: row.correction_for,
      ...(viewer.role === 'owner' && { scope: row.scope }),
      canCorrect: (carried || versionId !== active) && acceptingCorrections && viewer.role === 'guest' && message.canEdit,
      ...(row.context_json && { context: JSON.parse(row.context_json) as ReviewContext }),
      ...(row.current_anchor_context && { anchorContext: JSON.parse(row.current_anchor_context) as ReviewContext }),
      anchor: row.current_anchor ? JSON.parse(row.current_anchor) as Anchor : originalAnchor,
      replies: grouped.get(row.id) ?? [], attachments: files.get(row.id) ?? [] }
  })
}

function insertAttachments(commentId: string, attachments: UploadedAttachment[]) {
  const insert = db.prepare('INSERT INTO comment_attachments (id,comment_id,name,media_type,content) VALUES (?, ?, ?, ?, ?)')
  for (const { name, type, content } of attachments) insert.run(randomUUID(), commentId, name, type, content)
}

function recordClientActivity(projectId: string, kind: ClientActivity['kind'], author: string, at: string, commentId: string | null = null) {
  db.prepare('INSERT INTO client_activity (project_id, comment_id, kind, author, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(projectId, commentId, kind, author, at)
}

function updateWorkflowFromFeedback(context: ReturnType<typeof currentReview>, actor: ReviewActor) {
  const { page, version, round } = context
  if (round.state === 'approved' || round.state === 'closed') return
  const { mandatoryOpen } = feedbackCounts(page.id, version.id)
  if (mandatoryOpen) {
    const implicitRevision = version.artifact_id ? 0 : 1
    db.prepare(`
      UPDATE projects SET review_status = 'changes_requested', revision_count = revision_count + ?
      WHERE id = ? AND review_status = 'awaiting_review'
    `).run(implicitRevision, page.id)
    return
  }
  if (round.state === 'submitted' && !version.artifact_id) {
    db.prepare("UPDATE review_rounds SET state = 'open' WHERE id = ?").run(round.id)
    auditReview(context, actor, 'round.reopened_after_resolution', round.id, { before: { state: 'submitted' }, after: { state: 'open' } })
  }
  db.prepare("UPDATE projects SET review_status = 'awaiting_review' WHERE id = ? AND review_status = 'changes_requested'").run(page.id)
}

export function setCommentStatus(projectId: string, commentId: string, status: Status, viewer: ReviewViewer, expectedVersion?: string) {
  return transaction(() => {
    const context = currentReview(projectId, expectedVersion)
    const comment = db.prepare(`SELECT c.version_id, COALESCE(f.status,c.status) status, c.requests_change FROM comments c
      LEFT JOIN version_feedback f ON f.comment_id = c.id AND f.version_id = ?
      WHERE c.id = ? AND c.project_id = ? AND c.deleted_at IS NULL AND (c.version_id = ? OR f.comment_id IS NOT NULL)`)
      .get(context.version.id, commentId, projectId, context.version.id)
    if (!comment) return false
    if (comment.status !== status) {
      if (status === 'open' && comment.requests_change && context.round.state === 'approved') {
        throw new ApiError(409, 'Revoke approval or open a post-launch change request before reopening mandatory feedback.')
      }
      if (comment.version_id === context.version.id) db.prepare('UPDATE comments SET status = ? WHERE id = ?').run(status, commentId)
      else db.prepare('UPDATE version_feedback SET status = ? WHERE version_id = ? AND comment_id = ?').run(status, context.version.id, commentId)
      const actor = viewerActor(viewer)
      if (comment.requests_change) updateWorkflowFromFeedback(context, actor)
      auditReview(context, actor, 'comment.status_changed', commentId, { before: { status: comment.status as string }, after: { status } })
    }
    return true
  })
}

export function addComment(projectId: string, viewer: ReviewViewer, body: string, anchor: Anchor,
  attachments: UploadedAttachment[], requestsChange: boolean, options: { versionId?: string; key?: string; context?: ReviewContext; correctionFor?: string },
) {
  return transaction(() => {
    const actor = viewerActor(viewer)
    const input = { body, anchor, context: options.context, requestsChange, correctionFor: options.correctionFor,
      attachments: attachments.map(({ name, type, content }) => ({ name, type, checksum: createHash('sha256').update(content).digest('hex') })) }
    if (options.versionId && options.key) {
      const saved = replayReviewRequest<string>(projectId, options.versionId, actor, 'comment', options.key, input)
      if (saved) return saved
    }
    const review = currentReview(projectId, options.versionId)
    return idempotent(review, actor, 'comment', options.key, input, () => {
    if (viewer.role === 'guest') assertRoundOpen(review.round)
    if (review.version.artifact_id && !options.key) throw new ApiError(400, 'A comment request needs an idempotency key.')
    if (options.correctionFor) {
      const old = db.prepare('SELECT * FROM comments WHERE id = ? AND project_id = ? AND version_id != ? AND deleted_at IS NULL')
        .get(options.correctionFor, projectId, review.version.id) as MessageRow | undefined
      if (!old || !messagePermissions(old, viewer).canEdit) throw new ApiError(403, 'Only the original author can submit a correction.')
    }
    const allocated = db.prepare(`
      UPDATE projects SET next_comment_number = next_comment_number + 1
      WHERE id = ? RETURNING next_comment_number - 1 AS number
    `).get(projectId)!
    const id = randomUUID()
    const createdAt = new Date().toISOString()
    const author = reviewAuthor(viewer, review.page.client_name)
    db.prepare(`
      INSERT INTO comments (id, project_id, number, author, is_owner, guest_hash, google_hash, body, created_at, element_id, x, y,
        requests_change, mandatory, version_id, round_id, context_json, anchor_json, correction_for)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, projectId, allocated.number, author, Number(viewer.role === 'owner'),
      viewer.google ? null : viewer.guestHash, viewer.google?.subject_hash ?? null, body,
      createdAt, anchor?.elementId ?? null, anchor?.x ?? null, anchor?.y ?? null, Number(requestsChange), Number(requestsChange),
      review.version.id, review.round.id, options.context ? JSON.stringify(options.context) : null, anchor ? JSON.stringify(anchor) : null, options.correctionFor ?? null)
    if (attachments.length) insertAttachments(id, attachments)
    if (viewer.role === 'guest') recordClientActivity(projectId, 'comment', author, createdAt, id)
    if (requestsChange) updateWorkflowFromFeedback(review, actor)
    auditReview(review, actor, 'comment.created', id, { after: { mandatory: requestsChange, attachmentCount: attachments.length } })
    return id
    })
  })
}

export function findAttachment(projectId: string, attachmentId: string) {
  return db.prepare(`
    SELECT a.name, a.content FROM comment_attachments a JOIN comments c ON c.id = a.comment_id
    JOIN projects p ON p.id = c.project_id
    WHERE p.id = ? AND a.id = ? AND p.deleted_at IS NULL AND c.deleted_at IS NULL AND a.deleted_at IS NULL
  `).get(projectId, attachmentId) as { name: string; content: Uint8Array } | undefined
}

export function addReply(projectId: string, commentId: string, viewer: ReviewViewer, body: string, expectedVersion?: string) {
  return transaction(() => {
    const context = currentReview(projectId, expectedVersion)
    if (viewer.role === 'guest') assertRoundOpen(context.round)
    const createdAt = new Date().toISOString()
    const replyId = randomUUID()
    const author = reviewAuthor(viewer, context.page.client_name)
    const { changes } = db.prepare(`
      INSERT INTO replies (id, comment_id, author, is_owner, guest_hash, google_hash, body, created_at)
      SELECT ?, id, ?, ?, ?, ?, ?, ? FROM comments WHERE id = ? AND project_id = ? AND version_id = ? AND deleted_at IS NULL
    `).run(replyId, author, Number(viewer.role === 'owner'), viewer.google ? null : viewer.guestHash,
      viewer.google?.subject_hash ?? null, body, createdAt, commentId, projectId, context.version.id)
    if (changes && viewer.role === 'guest') recordClientActivity(projectId, 'reply', author, createdAt, commentId)
    if (changes) auditReview(context, viewerActor(viewer), 'reply.created', replyId, { after: { commentId } })
    return changes
  })
}

type AttachmentChanges = { additions: UploadedAttachment[]; removeIds: string[] }

function editCommentAttachments(commentId: string, body: string, changes?: AttachmentChanges) {
  const { additions = [], removeIds = [] } = changes ?? {}
  const changed = additions.length > 0 || removeIds.length > 0
  if (!changed && body) return false
  const existing = db.prepare('SELECT id FROM comment_attachments WHERE comment_id = ? AND deleted_at IS NULL').all(commentId)
  const ids = new Set(existing.map(({ id }) => id))
  if (removeIds.some((id) => !ids.has(id))) {
    throw new ApiError(409, 'The attachments changed. Reopen the editor and try again.')
  }
  const remaining = existing.length - removeIds.length + additions.length
  if (remaining > attachmentLimits.count) throw new ApiError(400, 'A comment can have up to three attachments.')
  if (!body && !remaining) throw new ApiError(400, 'Write a comment or attach a file.')
  if (removeIds.length) {
    const remove = db.prepare('UPDATE comment_attachments SET deleted_at = ? WHERE comment_id = ? AND id = ?')
    for (const id of removeIds) remove.run(new Date().toISOString(), commentId, id)
  }
  if (additions.length) insertAttachments(commentId, additions)
  return changed
}

export function changeMessage(
  projectId: string, commentId: string, replyId: string | null, viewer: ReviewViewer,
  change: { type: 'edit'; body: string; attachments?: AttachmentChanges } | { type: 'delete' }, expectedVersion?: string,
) {
  return transaction(() => {
    const context = currentReview(projectId, expectedVersion)
    if (viewer.role === 'guest') assertRoundOpen(context.round)
    const message = (replyId
      ? db.prepare(`
        SELECT r.* FROM replies r JOIN comments c ON c.id = r.comment_id
        WHERE c.project_id = ? AND c.id = ? AND c.version_id = ? AND r.id = ? AND r.deleted_at IS NULL AND c.deleted_at IS NULL
      `).get(projectId, commentId, context.version.id, replyId)
      : db.prepare('SELECT * FROM comments WHERE project_id = ? AND id = ? AND version_id = ? AND deleted_at IS NULL')
        .get(projectId, commentId, context.version.id)
    ) as MessageRow | undefined
    if (!message) return 'missing'
    const table = replyId ? 'replies' : 'comments'
    const permissions = messagePermissions(message, viewer)
    const at = new Date().toISOString()
    const revisionId = randomUUID()
    const files = replyId ? [] : db.prepare('SELECT id FROM comment_attachments WHERE comment_id = ? AND deleted_at IS NULL').all(commentId)
    if (change.type === 'edit') {
      if (!permissions.canEdit) return 'forbidden'
      const attachmentsChanged = !replyId && editCommentAttachments(commentId, change.body, change.attachments)
      if (message.body === change.body && !attachmentsChanged) return 'ok'
      db.prepare('UPDATE ' + table + ' SET body = ?, edited_at = ? WHERE id = ?').run(change.body, at, message.id)
    } else {
      if (!permissions.canDelete) return 'forbidden'
      db.prepare('UPDATE ' + table + ' SET deleted_at = ? WHERE id = ?').run(at, message.id)
      if (!replyId && 'requests_change' in message && message.requests_change) updateWorkflowFromFeedback(context, viewerActor(viewer))
    }
    db.prepare('INSERT INTO message_revisions VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(revisionId, projectId, commentId, replyId, message.body, JSON.stringify(files.map(({ id }) => id)), at)
    auditReview(context, viewerActor(viewer), (replyId ? 'reply.' : 'comment.') + (change.type === 'edit' ? 'edited' : 'deleted'), message.id,
      { before: { revisionId }, after: { commentId } })
    return 'ok'
  })
}
