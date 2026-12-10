import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import type { Request, RequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
import { limits } from '../shared/review.ts'
import { isViewport } from '../shared/review-context.ts'
import { isOwner } from './auth.ts'
import { ownerName } from './config.ts'
import { db, transaction, viewerActor } from './database.ts'
import { googleGuest } from './google-identity.ts'
import { ApiError } from './http.ts'
import { sharedRateLimits } from './rate-limit-store.ts'
import { shareGrant, verifiedApprover } from './review-access.ts'
import { assertRoundOpen, auditReview, currentReview, getVersion, idempotent, requireReviewPage } from './review-versions.ts'

const requireStaff: RequestHandler = async (req, _res, next) => {
  if (req.get('Authorization') !== undefined || !await isOwner(req)) throw new ApiError(401, 'Sign in to continue.')
  next()
}

const writeLimit = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  store: sharedRateLimits('review-extras'),
  message: { error: 'You are posting too quickly. Try again in a minute.' },
})

function resourceId(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)) {
    throw new ApiError(404, 'Resource not found.')
  }
  return value
}

function requestKey(req: Request) {
  const key = req.body?.idempotencyKey ?? req.get('Idempotency-Key')
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(key)) {
    throw new ApiError(400, 'A valid idempotency key is required.')
  }
  return key
}

async function requireCommentInReview(pageId: string, versionId: string, commentId: string, activeOnly = false) {
  const found = await db.prepare(`
    SELECT 1 FROM comments c WHERE c.project_id = ? AND c.id = ?
      AND (? = 0 OR c.deleted_at IS NULL)
      AND (c.version_id = ? OR EXISTS (
        SELECT 1 FROM version_feedback f WHERE f.page_id = c.project_id AND f.comment_id = c.id AND f.version_id = ?
      ))
  `).get(pageId, commentId, Number(activeOnly), versionId, versionId)
  if (!found) throw new ApiError(404, 'Comment not found in this review version.')
}

type InternalNote = { id: string; body: string; author: string; createdAt: string }

async function listNotes(pageId: string, versionId: string, commentId: string) {
  return (await db.prepare(`
    SELECT id, body, author, created_at AS createdAt FROM internal_feedback_notes
    WHERE page_id = ? AND version_id = ? AND comment_id = ? ORDER BY created_at, rowid
  `).all(pageId, versionId, commentId)) as InternalNote[]
}

export async function deviceSignoffs(pageId: string, versionId: string) {
  return (await db.prepare(`
    SELECT width, height, COUNT(*) AS count FROM device_signoffs
    WHERE page_id = ? AND version_id = ? GROUP BY width, height ORDER BY width, height
  `).all(pageId, versionId)) as { width: number; height: number; count: number }[]
}

export const reviewExtrasRouter = Router()
const notesPath = '/projects/:pageId/versions/:versionId/comments/:commentId/notes'

reviewExtrasRouter.get(notesPath, requireStaff, async (req, res) => {
  const [pageId, versionId, commentId] = [req.params.pageId, req.params.versionId, req.params.commentId].map(resourceId)
  await requireReviewPage(pageId)
  await getVersion(pageId, versionId)
  await requireCommentInReview(pageId, versionId, commentId)
  res.json({ notes: await listNotes(pageId, versionId, commentId) })
})

reviewExtrasRouter.post(notesPath, requireStaff, writeLimit, async (req, res) => {
  const [pageId, versionId, commentId] = [req.params.pageId, req.params.versionId, req.params.commentId].map(resourceId)
  const input = req.body?.body
  if (typeof input !== 'string' || !input.trim() || input.length > limits.message || input.includes('\0')) {
    throw new ApiError(400, 'Enter an internal note of up to ' + limits.message + ' characters.')
  }
  const body = input.trim()
  const key = requestKey(req)
  const actor = viewerActor({ role: 'owner', guestHash: null })
  const result = await transaction(async () => {
    const review = await currentReview(pageId, versionId)
    return idempotent(review, actor, 'internal_note', key, { commentId, body }, async () => {
      await requireCommentInReview(pageId, versionId, commentId, true)
      const id = randomUUID()
      await db.prepare(`
        INSERT INTO internal_feedback_notes (id,page_id,version_id,round_id,comment_id,author,body,created_at)
        VALUES (?,?,?,?,?,?,?,?)
      `).run(id, pageId, versionId, review.round.id, commentId, ownerName, body, new Date().toISOString())
      await auditReview(review, actor, 'internal_note.created', id, { after: { commentId } })
      return { id }
    })
  })
  res.status(201).json({ ...result, notes: await listNotes(pageId, versionId, commentId) })
})

reviewExtrasRouter.post('/reviews/:pageId/device-signoffs', writeLimit, async (req, res) => {
  const pageId = resourceId(req.params.pageId)
  if (req.get('Authorization') === undefined && await isOwner(req)) {
    throw new ApiError(403, 'Use a designated, verified approver account.')
  }
  if (!await shareGrant(req, pageId)) throw new ApiError(404, 'This review link is unavailable or has been revoked.')
  const google = await googleGuest(req)
  const emailHash = google?.email_hash
  if (!google || !emailHash) throw new ApiError(403, 'Use a designated, verified approver account.')
  const versionId = resourceId(req.body?.versionId)
  if (!isViewport(req.body)) throw new ApiError(400, 'Choose valid CSS viewport dimensions.')
  const { width, height } = req.body as { width: number; height: number }
  const key = requestKey(req)
  const actor = viewerActor({ role: 'guest', guestHash: null, google })
  const result = await transaction(async () => {
    const review = await currentReview(pageId, versionId)
    if (!await verifiedApprover(pageId, google)) throw new ApiError(403, 'Use a designated, verified approver account.')
    if (!review.version.artifact_id) throw new ApiError(409, 'This version has no immutable build for viewport sign-off.')
    return idempotent(review, actor, 'device_signoff', key, { width, height }, async () => {
      assertRoundOpen(review.round)
      const existing = await db.prepare(`
        SELECT id, approver_key FROM device_signoffs WHERE version_id = ? AND width = ? AND height = ?
          AND (approver_key = ? OR approver_email_hash = ?)
        ORDER BY (approver_key = ?) DESC LIMIT 1
      `).get(versionId, width, height, google.subject_hash, emailHash, google.subject_hash)
      if (existing?.approver_key === google.subject_hash) return { id: String(existing.id) }
      if (existing) throw new ApiError(409, 'This approver address already signed off on this viewport.')
      const id = randomUUID()
      await db.prepare(`
        INSERT INTO device_signoffs (id,page_id,version_id,round_id,approver_key,approver_email_hash,width,height,created_at)
        VALUES (?,?,?,?,?,?,?,?,?)
      `).run(id, pageId, versionId, review.round.id, google.subject_hash, emailHash, width, height, new Date().toISOString())
      await auditReview(review, actor, 'device.signoff_recorded', id, { after: { width, height } })
      return { id }
    })
  })
  res.status(201).json({ ...result, deviceSignoffs: await deviceSignoffs(pageId, versionId) })
})
