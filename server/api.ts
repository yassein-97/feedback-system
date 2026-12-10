import { Router } from 'express'
import type { Request, RequestHandler, Response } from 'express'
import { resolve } from 'node:path'
import { rateLimit } from 'express-rate-limit'
import { sharedRateLimits } from './rate-limit-store.ts'
import type { Anchor, ReviewContext } from '../shared/review.ts'
import { limits } from '../shared/review.ts'
import { isReviewAnchor, isReviewContext } from '../shared/review-context.ts'
import { attachmentLimits } from '../shared/attachments.ts'
import { closeSession, cookieToken, guestIdentity, hash, isOwner, openSession, passwordMatches } from './auth.ts'
import { googleClientId, importOrigins, loadPreviews, ownerEmail, ownerName, previewsDir } from './config.ts'
import { addComment, addReply, changeMessage, createProject, db, findAttachment, findProject, insertImportedPage, listProjects, listThreads, registerPreviews, renameProject, reviewAuthor, reviewClientName, transaction, viewerActor } from './database.ts'
import type { ReviewViewer } from './database.ts'
import { readCommentFiles, uploadedAttachments } from './attachments.ts'
import { connectGoogleGuest, disconnectGoogleGuest, googleGuest, issueGoogleNonce, verifyGoogleCredential } from './google-identity.ts'
import { ApiError } from './http.ts'
import { hasFormPreview } from './interactive-preview.ts'
import { captureImportedThumbnails, captureVersionThumbnail, ensureProjectThumbnail, scheduleThumbnailCapture } from './thumbnails.ts'
import { projectWorkflow, setCommentStatus } from './database.ts'
import { markNotificationsRead, notifications, workspaceAnalytics } from './analytics.ts'
import { reviewAccessRouter, shareGrant, verifiedApprover } from './review-access.ts'
import { createImportedPortfolio, findCreatedPortfolio, portfolioRouter, requireActivePortfolio, setPageArchived } from './portfolio.ts'
import { prepareImportedPage, prepareProjectPages, projectType, projectUrls } from './portfolio-import.ts'
import { reportingRouter } from './reporting.ts'
import { deviceSignoffs, reviewExtrasRouter } from './review-extras.ts'
import { activateVersion, assertPageWritable, auditReview, createChangeRequest, createDraft, currentReview,
  feedbackCounts, hasResolvedRequests, idempotent, markDeployment, requireReviewPage, reviewVersions, storeDraft, submitRound, updateRound } from './review-versions.ts'
import { approvalProgress, canRevokeApproval, revokeApproval, submitApproval } from './review-approvals.ts'
import { captureRegisteredBuild } from './version-artifacts.ts'
import { recordAudit } from './audit.ts'
import { previewTicket } from './preview-access.ts'
import { sendContent } from './response-content.ts'


const limitMessage = (error: string) => ({ error })
const signInLimit = rateLimit({
  store: sharedRateLimits('owner-sign-in'),
  windowMs: 15 * 60_000,
  limit: 8,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: limitMessage('Too many sign-in attempts. Try again in a few minutes.'),
})
const guestWriteLimit = rateLimit({
  store: sharedRateLimits('review-write'),
  windowMs: 60_000,
  limit: 20,
  skip: async (req) => !req.get('Authorization') && await isOwner(req),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: limitMessage('You are posting too quickly. Try again in a minute.'),
})

function field(value: unknown, max: number, label: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new ApiError(400, label + ' must be between 1 and ' + max + ' characters.')
  }
  return value.trim()
}

function commentBody(value: unknown) {
  const body = value ?? ''
  if (typeof body !== 'string' || body.length > limits.message) {
    throw new ApiError(400, 'Comment must be at most ' + limits.message + ' characters.')
  }
  return body.trim()
}

function anchorFrom(value: unknown): Anchor {
  if (!isReviewAnchor(value)) throw new ApiError(400, 'The comment position is invalid.')
  if (value === null) return null
  const { elementId, x, y, selector, fingerprint, stable } = value
  return { elementId, x, y, selector, fingerprint, stable }
}

function jsonField(value: unknown, label: string, req: Request) {
  if (typeof value !== 'string' || !req.is('multipart/form-data')) return value
  try { return JSON.parse(value) as unknown } catch { throw new ApiError(400, label + ' is invalid.') }
}

function contextFrom(value: unknown): ReviewContext | undefined {
  if (value === undefined) return
  if (!isReviewContext(value)) throw new ApiError(400, 'Preview context is invalid.')
  const { width, height, scrollX, scrollY, browser, os, fragment, query } = value
  return { width, height, scrollX, scrollY, browser, os, fragment,
    ...(query && { query: { lang: query.lang, theme: query.theme, dir: query.dir } }) }
}

const requireOwner: RequestHandler = async (req, _res, next) => {
  if (req.get('Authorization') !== undefined || !(await isOwner(req))) throw new ApiError(401, 'Sign in to continue.')
  next()
}

async function requireProject(projectId: string) {
  const project = await findProject(projectId)
  if (!project) throw new ApiError(404, 'Project not found.')
  return project
}

async function reviewRole(req: Request, projectId: string) {
  if (req.get('Authorization') !== undefined) {
    if (await shareGrant(req, projectId)) return 'guest'
    throw new ApiError(404, 'This review link is unavailable or has been revoked.')
  }
  if (await isOwner(req)) return 'owner'
  throw new ApiError(401, 'Sign in or use a valid shared review link.')
}

async function reviewViewer(req: Request, projectId: string, res?: Response): Promise<ReviewViewer> {
  const role = await reviewRole(req, projectId)
  return role === 'guest' ? { role, guestHash: guestIdentity(req, res), google: await googleGuest(req) } : { role, guestHash: null }
}

function resourceId(value: unknown) {
  if (typeof value !== 'string'
    || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)) {
    throw new ApiError(404, 'Resource not found.')
  }
  return value
}

function expectedVersion(req: Request, required = false) {
  const header = req.get('X-Review-Version')
  const body = req.body?.versionId
  if (header !== undefined && body !== undefined && body !== header) throw new ApiError(400, 'Review version values disagree.')
  const id = header ?? body
  if (id === undefined && required) throw new ApiError(400, 'A review version is required.')
  return id === undefined ? undefined : resourceId(id)
}

function requestKey(req: Request, required = false) {
  const key = req.body?.idempotencyKey ?? req.get('Idempotency-Key')
  if (key === undefined && !required) return undefined
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(key)) throw new ApiError(400, 'A valid idempotency key is required.')
  return key
}

export const previews = loadPreviews()
let registeredPreviews: Promise<void> | undefined
export const api = Router()
api.use(async (_req, _res, next) => {
  await (registeredPreviews ??= registerPreviews(previews).catch((error) => {
    registeredPreviews = undefined
    throw error
  }))
  next()
})
api.use(reviewAccessRouter, portfolioRouter, reportingRouter, reviewExtrasRouter)

api.get('/health', async (_req, res) => {
  await db.prepare('SELECT 1').get()
  res.json({ status: 'ok' })
})

api.get('/session', async (req, res) => {
  res.json({ owner: await isOwner(req) ? { name: ownerName } : null })
})

api.post('/session', signInLimit, async (req, res) => {
  const email = field(req.body?.email, 254, 'Email').toLowerCase()
  const password = req.body?.password
  if (typeof password !== 'string' || password.length > 256 || !password.length) {
    throw new ApiError(400, 'Enter your password.')
  }
  if (!(await passwordMatches(password)) || email !== ownerEmail) {
    throw new ApiError(401, 'The email or password is incorrect.')
  }
  await openSession(req, res)
  res.json({ owner: { name: ownerName } })
})

api.delete('/session', async (req, res) => {
  await closeSession(req, res)
  res.sendStatus(204)
})

api.get('/projects', requireOwner, async (_req, res) => {
  res.json({ projects: await listProjects(), previews, importOrigins })
})

api.get('/analytics', requireOwner, async (req, res) => {
  res.json(await workspaceAnalytics(req.query.timeZone))
})

api.get('/notifications', requireOwner, async (_req, res) => {
  res.json(await notifications())
})

api.patch('/notifications', requireOwner, async (req, res) => {
  const { scope, id } = req.body ?? {}
  if ((scope !== 'one' && scope !== 'through') || !Number.isSafeInteger(id) || id < 1) {
    throw new ApiError(400, 'Invalid notification selection.')
  }
  res.json(await markNotificationsRead(scope, id))
})

api.post('/portfolios', requireOwner, async (req, res) => {
  const name = field(req.body?.name, limits.project, 'Project name')
  const type = projectType(req.body?.type)
  const urls = projectUrls(type, req.body?.urls)
  const key = requestKey(req)
  const fingerprint = hash(JSON.stringify({ name, type, urls }))
  const replay = await findCreatedPortfolio(key, fingerprint)
  if (replay) { res.status(201).json(replay); return }
  const controller = new AbortController()
  const cancel = () => controller.abort()
  res.once('close', cancel)
  try {
    const pages = await prepareProjectPages(urls, controller.signal)
    if (controller.signal.aborted) return
    if (!(await isOwner(req))) throw new ApiError(401, 'Sign in to finish creating this project.')
    const { created, portfolio, projects } = await createImportedPortfolio(name, type, pages, key, fingerprint)
    if (created) scheduleThumbnailCapture(() => captureImportedThumbnails(pages.map(({ id }) => id)))
    res.status(201).json({ portfolio, projects })
  } finally {
    res.off('close', cancel)
  }
})

api.post('/projects', requireOwner, async (req, res) => {
  const name = field(req.body?.name, limits.project, 'Project name')
  const portfolioId = req.body?.portfolioId === undefined ? undefined : resourceId(req.body.portfolioId)
  if (portfolioId) await requireActivePortfolio(portfolioId)
  if (req.body?.previewUrl !== undefined) {
    if (req.body.previewId !== undefined) throw new ApiError(400, 'Choose one landing page source.')
    const preview = await prepareImportedPage(field(req.body.previewUrl, 2048, 'Landing page URL'))
    if (!(await isOwner(req))) throw new ApiError(401, 'Sign in to finish adding this landing page.')
    const created = await transaction(() => insertImportedPage(name, preview, portfolioId))
    scheduleThumbnailCapture(() => captureImportedThumbnails([preview.id]))
    res.status(201).json({ project: created })
    return
  }
  const preview = previews.find(({ id }) => id === req.body?.previewId)
  if (!preview) throw new ApiError(400, 'Select a registered preview.')
  let artifact: ReturnType<typeof captureRegisteredBuild>
  try { artifact = captureRegisteredBuild(preview.id) } catch (error) {
    await recordAudit({ actor: 'workspace-owner', role: 'owner', action: 'version.capture_failed', portfolioId, targetId: preview.id })
    throw error
  }
  const created = await transaction(async () => {
    const page = await createProject(name, preview.id, portfolioId)
    const actor = { actor: 'workspace-owner', role: 'owner' as const }
    const versionId = await storeDraft(page.id, { name: 'Initial review', author: ownerName, summary: '' }, artifact, actor)
    await activateVersion(page.id, versionId, null, actor)
    return { pageId: page.id, versionId }
  })
  scheduleThumbnailCapture(() => captureVersionThumbnail(created.versionId))
  res.status(201).json({ project: await findProject(created.pageId) })
})

api.get('/projects/:projectId/thumbnail', requireOwner, async (req, res) => {
  const id = resourceId(req.params.projectId)
  const image = await ensureProjectThumbnail(id)
  if (image) { res.type('jpeg').send(Buffer.from(image)); return }
  const demo = await db.prepare("SELECT 1 FROM projects WHERE id = ? AND preview_id = 'demo' AND deleted_at IS NULL").get(id)
  if (demo) { res.sendFile(resolve(previewsDir, 'demo', 'lounge.jpg')); return }
  throw new ApiError(404, 'Thumbnail not found.')
})

api.patch('/projects/:projectId', requireOwner, async (req, res) => {
  const id = resourceId(req.params.projectId)
  const name = field(req.body?.name, limits.project, 'Project name')
  const project = await transaction(async () => {
    const page = await requireReviewPage(id)
    assertPageWritable(page)
    const updated = await renameProject(id, name)
    if (page.name !== name) await recordAudit({ actor: 'workspace-owner', role: 'owner', action: 'page.renamed', pageId: id, targetId: id })
    return updated
  })
  res.json({ project })
})

api.delete('/projects/:projectId', requireOwner, async (req, res) => {
  await setPageArchived(resourceId(req.params.projectId), true, 'Archived from the project library.')
  res.sendStatus(204)
})

async function reviewResponse(req: Request, res: Response, projectId: string, viewer: ReviewViewer, requested?: string) {
  const page = await requireReviewPage(projectId)
  const history = await reviewVersions(page, viewer.role === 'owner', requested)
  const { id, name, preview: source, activeShare, workflow } = await requireProject(projectId)
  const { version, round, readOnly } = history
  const grant = viewer.role === 'guest' ? await shareGrant(req, projectId) : null
  if (viewer.role === 'guest' && !grant) throw new ApiError(404, 'Review link not available.')
  const path = version?.available ? await previewTicket(req, res, projectId, version.id, grant, viewer.guestHash) : undefined
  if (version?.legacy && version.id === page.active_version_id) await previewTicket(req, res, projectId, version.id, grant, viewer.guestHash, source.id)
  const preview = path ? { id: version!.id, name: source.name, path, isolated: true }
    : source.sourceUrl && await hasFormPreview(source.id) ? { ...source, embeddedForms: true } : source
  const actor = viewerActor(viewer)
  if (grant && version && viewer.guestHash) {
    const accessActor = viewer.google ? actor.actor : 'guest-' + viewer.guestHash
    const action = viewer.google ? 'review.verified_activity' : 'review.link_opened'
    if (!await db.prepare(`SELECT 1 FROM audit_events WHERE page_id = ? AND version_id = ? AND actor = ? AND action = ? AND occurred_at >= ? LIMIT 1`)
      .get(projectId, version.id, accessActor, action, new Date(Date.now() - 15 * 60_000).toISOString())) {
      await recordAudit({ actor: accessActor, role: 'guest', action, pageId: projectId, versionId: version.id, roundId: round?.id, targetId: projectId })
    }
  }
  const counts = version ? await feedbackCounts(projectId, version.id) : { mandatoryOpen: 0, optionalOpen: 0 }
  const submittedAndResolved = round?.state === 'submitted' && counts.mandatoryOpen === 0
  const approvalRound = Boolean(version && version.id === page.active_version_id && (version.available || version.legacy)
    && !page.archived_at && !page.cancelled_at && workflow.status !== 'approved'
    && (round?.state === 'open' || submittedAndResolved))
  const readyForDecision = Boolean(viewer.role === 'guest' && version && approvalRound && counts.mandatoryOpen === 0
    && (submittedAndResolved || await hasResolvedRequests(projectId, version.number)))
  const canSignoff = Boolean(viewer.role === 'guest' && version?.available && !readOnly
    && round?.state === 'open' && await verifiedApprover(projectId, viewer.google))
  const canRevoke = Boolean(version && version.id === page.active_version_id && version.id !== page.deployed_version_id
    && !page.archived_at && !page.cancelled_at && workflow.status === 'approved'
    && await canRevokeApproval(projectId, version.id, actor, viewer.google))
  const draftActor = viewer.role === 'owner' ? cookieToken(req)
    : viewer.google && viewer.guestHash ? [viewer.google.subject_hash, viewer.guestHash, grant] : null
  return { ...history, ...counts,
    project: { id, name, preview, activeShare, workflow }, role: viewer.role, portfolioId: page.portfolio_id,
    ...(viewer.role === 'guest' && { clientName: reviewClientName(page.client_name) }),
    deployed: Boolean(page.deployed_version_id), deployedVersionId: page.deployed_version_id, activeVersionId: page.active_version_id,
    revisionLimit: page.revision_limit, reminderHours: page.reminder_hours,
    reminderDue: Boolean(round?.state === 'open' && round.dueAt && page.reminder_hours && Date.parse(round.dueAt) - Date.now() <= page.reminder_hours * 3600_000),
    canApprove: approvalRound && viewer.role === 'guest',
    canSignoff,
    readyForDecision,
    canRevoke,
    ...(viewer.role === 'owner' && { changeRequests: await db.prepare(`SELECT id,body,created_at AS createdAt,draft_version_id AS draftVersionId
      FROM page_change_requests WHERE page_id = ? ORDER BY created_at DESC LIMIT 100`).all(projectId) }),
    ...(version && { approvalProgress: await approvalProgress(version.id), deviceSignoffs: await deviceSignoffs(projectId, version.id) }),
    ...(draftActor && version && { draftScope: hash(JSON.stringify(['review-draft', draftActor, version.id])) }),
    threads: version ? await listThreads(projectId, viewer, version.id, readOnly) : [],
    ...(viewer.role === 'guest' && googleClientId && { google: { clientId: googleClientId, name: viewer.google?.display_name } }),
  }
}

api.get('/reviews/:projectId', async (req, res) => {
  const projectId = resourceId(req.params.projectId)
  const viewer = await reviewViewer(req, projectId, res)
  res.json(await reviewResponse(req, res, projectId, viewer, req.query.version === undefined ? undefined : resourceId(req.query.version)))
})

api.post('/reviews/:projectId/approve', guestWriteLimit, async (req, res) => {
  const projectId = resourceId(req.params.projectId)
  const viewer = await reviewViewer(req, projectId, res)
  if (viewer.role !== 'guest') throw new ApiError(403, 'Only a client with a valid review link can approve this page.')
  const actor = viewerActor(viewer)
  const acknowledgeOpen = req.body?.acknowledgeOpen === true
  const result = await transaction(async () => {
    const context = await currentReview(projectId, expectedVersion(req, true))
    return await idempotent(context, actor, 'approve', requestKey(req, true), { acknowledgeOpen },
      () => submitApproval(context, actor, viewer.google?.display_name ?? 'Client reviewer', acknowledgeOpen))
  })
  res.json({ ...result, ...await reviewResponse(req, res, projectId, viewer), workflow: await projectWorkflow(projectId) })
})

function deadlineOptions(req: Request) {
  const { dueAt, timeZone } = req.body ?? {}
  if (dueAt !== undefined && dueAt !== null) {
    const parts = typeof dueAt === 'string' && /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(dueAt)
    const localDate = parts && new Date(parts[1] + '-' + parts[2] + '-' + parts[3] + 'T00:00:00Z')
    if (!parts || !localDate || localDate.getUTCDate() !== Number(parts[3]) || !(Date.parse(dueAt) > Date.now())) {
      throw new ApiError(400, 'Choose a future deadline with an explicit timezone offset.')
    }
  }
  if (timeZone !== undefined) {
    if (typeof timeZone !== 'string' || timeZone.length > 64) throw new ApiError(400, 'Choose a valid display timezone.')
    try { new Intl.DateTimeFormat('en', { timeZone }) } catch { throw new ApiError(400, 'Choose a valid display timezone.') }
  }
  return { dueAt: !dueAt ? dueAt as undefined | null : new Date(dueAt).toISOString(), timeZone: timeZone as string | undefined }
}

const staff = { actor: 'workspace-owner', role: 'owner' as const }

api.post('/reviews/:projectId/versions', requireOwner, async (req, res) => {
  const pageId = resourceId(req.params.projectId)
  const name = field(req.body?.name, 100, 'Version name')
  const summary = req.body?.summary === undefined || req.body.summary === '' ? '' : field(req.body.summary, 2000, 'Revision summary')
  const copyVersionId = req.body?.copyVersionId === undefined ? undefined : resourceId(req.body.copyVersionId)
  const previewId = req.body?.previewId
  if (previewId !== undefined && (copyVersionId || !previews.some(({ id }) => id === previewId))) throw new ApiError(400, 'Choose one registered build or a version to restore.')
  const id = await createDraft(pageId, { name, summary, author: ownerName, previewId, copyVersionId }, staff, requestKey(req))
  res.status(201).json({ id })
})

api.post('/reviews/:projectId/versions/:versionId/activate', requireOwner, async (req, res) => {
  const pageId = resourceId(req.params.projectId)
  const id = resourceId(req.params.versionId)
  const expectedActive = req.body?.expectedActive === null ? null : resourceId(req.body?.expectedActive)
  const overrideReason = req.body?.overrideReason ? field(req.body.overrideReason, 500, 'Authorization reason') : undefined
  const options = deadlineOptions(req)
  await transaction(() => activateVersion(pageId, id, expectedActive, staff, { ...options, overrideReason }))
  scheduleThumbnailCapture(() => captureVersionThumbnail(id))
  res.sendStatus(204)
})

api.patch('/reviews/:projectId/revision-policy', requireOwner, async (req, res) => {
  const pageId = resourceId(req.params.projectId)
  const { revisionLimit, reminderHours = null } = req.body ?? {}
  if ((revisionLimit !== null && (!Number.isInteger(revisionLimit) || revisionLimit < 1 || revisionLimit > 100))
    || (reminderHours !== null && (!Number.isInteger(reminderHours) || reminderHours < 1 || reminderHours > 168))) {
    throw new ApiError(400, 'Choose a revision limit between 1 and 100 and a reminder between 1 and 168 hours.')
  }
  await transaction(async () => {
    const page = await requireReviewPage(pageId)
    assertPageWritable(page)
    await db.prepare('UPDATE projects SET revision_limit = ?, reminder_hours = ? WHERE id = ?').run(revisionLimit, reminderHours, pageId)
    await recordAudit({ ...staff, action: 'page.revision_policy_changed', pageId, targetId: pageId,
      before: { revisionLimit: page.revision_limit, reminderHours: page.reminder_hours }, after: { revisionLimit, reminderHours } })
  })
  res.sendStatus(204)
})

api.patch('/reviews/:projectId/round', requireOwner, async (req, res) => {
  const pageId = resourceId(req.params.projectId)
  const versionId = resourceId(expectedVersion(req))
  const { action } = req.body ?? {}
  if (action !== 'pause' && action !== 'resume' && action !== 'deadline') throw new ApiError(400, 'Choose a review round action.')
  const reason = field(req.body?.reason, 500, 'Reason')
  const options = deadlineOptions(req)
  if (action === 'deadline' && options.dueAt === undefined) throw new ApiError(400, 'Choose a new deadline or clear the current one.')
  await updateRound(pageId, versionId, staff, { action, reason, ...options })
  res.sendStatus(204)
})

api.post('/reviews/:projectId/round/submit', guestWriteLimit, async (req, res) => {
  const pageId = resourceId(req.params.projectId)
  const viewer = await reviewViewer(req, pageId)
  if (viewer.role !== 'guest') throw new ApiError(403, 'Only an authorized reviewer can submit changes.')
  await transaction(async () => {
    const context = await currentReview(pageId, expectedVersion(req))
    const actor = viewerActor(viewer)
    return idempotent(context, actor, 'submit_round', requestKey(req, true), {}, () => submitRound(context, actor))
  })
  res.json({ ...await reviewResponse(req, res, pageId, viewer), workflow: await projectWorkflow(pageId) })
})

api.post('/reviews/:projectId/approval/revoke', guestWriteLimit, async (req, res) => {
  const pageId = resourceId(req.params.projectId)
  const viewer = await reviewViewer(req, pageId)
  const reason = field(req.body?.reason, 500, 'Revocation reason')
  await transaction(async () => {
    const context = await currentReview(pageId, expectedVersion(req, true))
    const actor = viewerActor(viewer)
    return await idempotent(context, actor, 'revoke_approval', requestKey(req), { reason }, async () => {
      await revokeApproval(context, actor, viewer.google, reason)
      return { revoked: true }
    })
  })
  res.json({ ...await reviewResponse(req, res, pageId, viewer), workflow: await projectWorkflow(pageId) })
})

api.post('/reviews/:projectId/deployment', requireOwner, async (req, res) => {
  const pageId = resourceId(req.params.projectId)
  await markDeployment(pageId, resourceId(expectedVersion(req)), staff)
  res.sendStatus(204)
})

api.post('/reviews/:projectId/change-requests', guestWriteLimit, async (req, res) => {
  const pageId = resourceId(req.params.projectId)
  const viewer = await reviewViewer(req, pageId, res)
  const body = field(req.body?.body, limits.message, 'Change request')
  const result = await transaction(async () => {
    const context = await currentReview(pageId, expectedVersion(req))
    const actor = viewerActor(viewer)
    return await idempotent(context, actor, 'post_launch_change', requestKey(req, true), { body },
      () => createChangeRequest(context, actor, reviewAuthor(viewer, context.page.client_name), body))
  })
  res.status(201).json({ id: result.id })
})

const googlePath = '/reviews/:projectId/identity/google'
async function requireGoogleGuest(req: Request) {
  const projectId = resourceId(req.params.projectId)
  if (await reviewRole(req, projectId) !== 'guest' || !googleClientId) {
    throw new ApiError(404, 'Google sign-in is unavailable for this review.')
  }
  return projectId
}

api.post(googlePath + '/challenge', guestWriteLimit, async (req, res) => {
  const projectId = await requireGoogleGuest(req)
  res.json({ nonce: await issueGoogleNonce(projectId, guestIdentity(req, res)!) })
})

api.post(googlePath, guestWriteLimit, async (req, res) => {
  const projectId = await requireGoogleGuest(req)
  const guest = guestIdentity(req)
  if (!guest) throw new ApiError(400, 'Reopen Google sign-in and try again.')
  const identity = await verifyGoogleCredential(req.body?.credential)
  await requireGoogleGuest(req)
  await connectGoogleGuest(req, res, projectId, guest, identity)
  res.json({ name: identity.name, threads: await listThreads(projectId, {
    role: 'guest', guestHash: guest, google: { subject_hash: identity.subject, display_name: identity.name },
  }) })
})

api.delete(googlePath, guestWriteLimit, async (req, res) => {
  const projectId = await requireGoogleGuest(req)
  await disconnectGoogleGuest(req, res)
  res.json({ threads: await listThreads(projectId, { role: 'guest', guestHash: guestIdentity(req) }) })
})

api.get('/reviews/:projectId/attachments/:attachmentId', async (req, res) => {
  const projectId = resourceId(req.params.projectId)
  await reviewRole(req, projectId)
  const file = await findAttachment(projectId, resourceId(req.params.attachmentId))
  if (!file) throw new ApiError(404, 'Attachment not found in this project.')
  await sendContent(res.attachment(file.name).type('application/octet-stream'), Buffer.from(file.content))
})

const readReviewCommentFiles: RequestHandler = async (req, res, next) => {
  await reviewRole(req, resourceId(req.params.projectId))
  readCommentFiles(req, res, next)
}

api.post('/reviews/:projectId/comments', guestWriteLimit, readReviewCommentFiles, async (req, res) => {
  const projectId = resourceId(req.params.projectId)
  const viewer = await reviewViewer(req, projectId, res)
  await requireProject(projectId)
  const files = uploadedAttachments(req)
  const body = commentBody(req.body?.body)
  if (!body) throw new ApiError(400, 'Write a comment before saving.')
  const anchor = anchorFrom(jsonField(req.body?.anchor ?? null, 'The comment position', req))
  const requestChange = req.body?.requestsChange
  if (requestChange !== undefined && ![true, false, 'true', 'false'].includes(requestChange)) {
    throw new ApiError(400, 'Invalid change request.')
  }
  const requestsChange = viewer.role === 'guest' && requestChange !== false && requestChange !== 'false'
  const id = await addComment(projectId, viewer, body, anchor, files, requestsChange, {
    versionId: expectedVersion(req), key: requestKey(req), context: contextFrom(jsonField(req.body?.context, 'Preview context', req)),
    correctionFor: req.body?.correctionFor === undefined ? undefined : resourceId(req.body.correctionFor),
  })
  res.status(201).json({ id, threads: await listThreads(projectId, viewer), workflow: await projectWorkflow(projectId) })
})

api.post('/reviews/:projectId/comments/:commentId/replies', guestWriteLimit, async (req, res) => {
  const projectId = resourceId(req.params.projectId)
  const commentId = resourceId(req.params.commentId)
  const viewer = await reviewViewer(req, projectId, res)
  const body = field(req.body?.body, limits.message, 'Reply')
  if (!(await addReply(projectId, commentId, viewer, body, expectedVersion(req)))) {
    throw new ApiError(404, 'Comment not found in this project.')
  }
  res.status(201).json({ threads: await listThreads(projectId, viewer) })
})

api.patch('/reviews/:projectId/comments/:commentId', async (req, res) => {
  const projectId = resourceId(req.params.projectId)
  const commentId = resourceId(req.params.commentId)
  const viewer = await reviewViewer(req, projectId)
  if (viewer.role !== 'owner') throw new ApiError(403, 'Only the owner can change the status.')
  const status = req.body?.status
  if (status !== 'open' && status !== 'resolved') throw new ApiError(400, 'Invalid comment status.')
  if (!(await setCommentStatus(projectId, commentId, status, viewer, expectedVersion(req)))) throw new ApiError(404, 'Comment not found in this project.')
  res.json({ threads: await listThreads(projectId, viewer), workflow: await projectWorkflow(projectId) })
})

const commentPath = '/reviews/:projectId/comments/:commentId'
const replyPath = commentPath + '/replies/:replyId'

api.patch(commentPath + '/anchor', requireOwner, async (req, res) => {
  const pageId = resourceId(req.params.projectId)
  const commentId = resourceId(req.params.commentId)
  const anchor = anchorFrom(req.body?.anchor)
  if (!anchor) throw new ApiError(400, 'Select an element to reattach this comment.')
  const anchorContext = contextFrom(req.body?.context)
  const encodedAnchor = JSON.stringify(anchor)
  const encodedContext = anchorContext ? JSON.stringify(anchorContext) : null
  await transaction(async () => {
    const context = await currentReview(pageId, expectedVersion(req))
    const local = await db.prepare(`UPDATE comments SET reattached_anchor_json = ?, reattached_context_json = ?
      WHERE id = ? AND version_id = ? AND deleted_at IS NULL AND element_id IS NOT NULL`)
      .run(encodedAnchor, encodedContext, commentId, context.version.id)
    const changes = local.changes || (await db.prepare(`UPDATE version_feedback SET anchor_json = ?, anchor_context_json = ?
      WHERE version_id = ? AND comment_id = ? AND EXISTS (
        SELECT 1 FROM comments WHERE id = ? AND element_id IS NOT NULL AND deleted_at IS NULL
      )`).run(encodedAnchor, encodedContext, context.version.id, commentId, commentId)).changes
    if (!changes) throw new ApiError(404, 'An anchored comment was not found on this version.')
    await auditReview(context, staff, 'comment.reattached', commentId)
  })
  res.json({ threads: await listThreads(pageId, { role: 'owner', guestHash: null }) })
})

api.patch(commentPath + '/scope', requireOwner, async (req, res) => {
  const pageId = resourceId(req.params.projectId)
  const commentId = resourceId(req.params.commentId)
  const { scope } = req.body ?? {}
  if (!['in_scope','out_of_scope','clarification',null].includes(scope)) throw new ApiError(400, 'Choose a valid revision scope.')
  await transaction(async () => {
    const context = await currentReview(pageId, expectedVersion(req))
    const carried = await db.prepare('SELECT scope FROM version_feedback WHERE version_id = ? AND comment_id = ?').get(context.version.id, commentId)
    const found = carried ?? await db.prepare('SELECT scope FROM comments WHERE version_id = ? AND id = ? AND deleted_at IS NULL').get(context.version.id, commentId)
    if (!found) throw new ApiError(404, 'Comment was not found on this version.')
    if (carried) await db.prepare('UPDATE version_feedback SET scope = ? WHERE version_id = ? AND comment_id = ?').run(scope, context.version.id, commentId)
    else await db.prepare('UPDATE comments SET scope = ? WHERE id = ?').run(scope, commentId)
    await auditReview(context, staff, 'comment.scope_changed', commentId, { before: { scope: found.scope as string | null }, after: { scope } })
  })
  res.json({ threads: await listThreads(pageId, { role: 'owner', guestHash: null }) })
})

function removedAttachmentIds(req: Request) {
  let ids: unknown = req.body?.removedAttachmentIds ?? []
  if (req.is('multipart/form-data') && typeof ids === 'string') {
    try { ids = JSON.parse(ids) } catch { throw new ApiError(400, 'Invalid attachment selection.') }
  }
  if (!Array.isArray(ids) || ids.length > attachmentLimits.count) throw new ApiError(400, 'Invalid attachment selection.')
  return [...new Set(ids.map(resourceId))]
}

const manageMessage: RequestHandler = async (req, res) => {
  const projectId = resourceId(req.params.projectId)
  const commentId = resourceId(req.params.commentId)
  const replyId = req.params.replyId ? resourceId(req.params.replyId) : null
  const viewer = await reviewViewer(req, projectId)
  const label = replyId ? 'Reply' : 'Comment'
  const change = req.method === 'DELETE'
    ? { type: 'delete' as const }
    : replyId
      ? { type: 'edit' as const, body: field(req.body?.body, limits.message, label) }
      : { type: 'edit' as const, body: commentBody(req.body?.body),
        attachments: { additions: uploadedAttachments(req), removeIds: removedAttachmentIds(req) } }
  const result = await changeMessage(projectId, commentId, replyId, viewer, change, expectedVersion(req))
  if (result === 'missing') throw new ApiError(404, label + ' not found in this project.')
  if (result === 'forbidden') {
    throw new ApiError(403, change.type === 'edit' ? 'You can only edit your own feedback.' : 'You cannot delete this feedback.')
  }
  res.json({ threads: await listThreads(projectId, viewer), workflow: await projectWorkflow(projectId) })
}

api.patch(commentPath + '/text', guestWriteLimit, readReviewCommentFiles, manageMessage)
api.patch(replyPath, guestWriteLimit, manageMessage)
api.delete([commentPath, replyPath], guestWriteLimit, manageMessage)
