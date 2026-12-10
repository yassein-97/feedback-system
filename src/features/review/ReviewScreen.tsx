import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, BadgeCheck, Link2, MessageCircle, MousePointer2, PencilLine, UserRound } from 'lucide-react'
import { phoneViewportQuery, viewportForWidth } from '../../../shared/review-context.ts'
import type { Anchor, Mode, Review, ReviewContext, Status, Thread } from '../../../shared/review.ts'
import type { Workflow } from '../../../shared/workflow.ts'
import { errorMessage, request, RequestError } from '../../api.ts'
import { Brand, Notice } from '../../ui.tsx'
import { PreviewStage } from '../preview/PreviewStage.tsx'
import type { LocateRequest } from '../preview/PreviewStage.tsx'
import { forgetComment } from '../preview/comment-storage.ts'
import { CommentsPanel } from './CommentsPanel.tsx'
import type { FeedbackFilters } from './CommentsPanel.tsx'
import type { AttachmentEdit } from './Attachments.tsx'
import { SignIn } from '../auth/SignIn.tsx'
import { ShareDialog } from '../sharing/ShareDialog.tsx'
import { ReviewAccessForm } from '../sharing/ReviewAccessForm.tsx'
import { GoogleIdentityDialog } from './GoogleIdentityDialog.tsx'
import { ApprovalButton } from './ApprovalButton.tsx'
import { ApprovalDialog } from './ApprovalDialog.tsx'
import { ReviewStatusBadge } from './ReviewStatusBadge.tsx'
import { ReviewResolutionToast } from './ReviewResolutionToast.tsx'
import { ReviewActionDialog } from './ReviewActionDialog.tsx'
import type { ActionKind } from './ReviewActionDialog.tsx'
import { versionLabel } from './version-label.ts'
import { NotificationBell } from '../dashboard/NotificationBell.tsx'
import type { OpenReview } from '../dashboard/ActivityList.tsx'
import './review.css'

const identityPath = '/identity/google'
const roundStatus = { paused: 'Paused', submitted: 'Changes submitted', approved: 'Approved', closed: 'Closed', overdue: 'Overdue' }

function subscribeToPhoneViewport(onChange: () => void) {
  const query = window.matchMedia(phoneViewportQuery)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

function isPhoneViewport() {
  return window.matchMedia(phoneViewportQuery).matches
}

function messagePath(commentId: string, replyId: string | null) {
  const path = '/comments/' + commentId
  return replyId ? path + '/replies/' + replyId : path
}

function commentPayload(fields: Record<string, unknown>, files: File[]) {
  if (!files.length) return fields
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) form.set(name, typeof value === 'string' ? value : JSON.stringify(value))
  }
  for (const file of files) form.append('attachments', file)
  return form
}

function reviewHref(version?: string) {
  const url = new URL(window.location.href)
  url.searchParams.delete('comment')
  url.searchParams.delete('correction')
  if (version) url.searchParams.set('version', version)
  else url.searchParams.delete('version')
  return url.pathname + url.search + url.hash
}

function correctionHref(commentId: string) {
  const url = new URL(reviewHref(), window.location.origin)
  url.searchParams.set('correction', commentId)
  return url.pathname + url.search + url.hash
}

function requestedCorrection() {
  const id = new URLSearchParams(window.location.search).get('correction')
  return id && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id) ? id : null
}

function threadLocation(thread: Thread, version?: string): LocateRequest {
  return {
    anchor: thread.anchor, context: thread.anchorContext ?? thread.context,
    reference: Boolean(!thread.reattached && thread.originVersionId && thread.originVersionId !== version),
  }
}

type PendingAction = { kind: ActionKind | 'approve'; version: string; correctionFor?: string }

export function ReviewScreen({ projectId, versionId, token, shareToken, initialThread, onShareToken, onProjects, onProjectOverview, onOpenReview }: {
  projectId: string; versionId?: string; token?: string; shareToken?: string
  initialThread: string | null; onShareToken: (token?: string) => void; onProjects: () => void
  onProjectOverview?: () => void; onOpenReview: OpenReview
}) {
  const path = '/reviews/' + projectId
  const reviewPath = versionId ? path + '?version=' + encodeURIComponent(versionId) : path
  const [review, setReview] = useState<Review>()
  const [failure, setFailure] = useState<{ status?: number; message: string }>()
  const [syncError, setSyncError] = useState('')
  const [retry, setRetry] = useState(0)
  const [mode, setMode] = useState<Mode>('comment')
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [feedbackFilters, setFeedbackFilters] = useState<FeedbackFilters>({ status: 'all', query: '' })
  const [sharing, setSharing] = useState(false)
  const [identifying, setIdentifying] = useState(false)
  const [action, setAction] = useState<PendingAction>()
  const [announcement, setAnnouncement] = useState('')
  const phone = useSyncExternalStore(subscribeToPhoneViewport, isPhoneViewport)
  const [available, setAvailable] = useState(new Set<string>())
  const [viewport, setViewport] = useState<{ width: number; height: number }>()
  const [previewControlsHost, setPreviewControlsHost] = useState<HTMLDivElement | null>(null)
  const [generalCommentHost, setGeneralCommentHost] = useState<HTMLDivElement | null>(null)
  const [deviceSignoffHost, setDeviceSignoffHost] = useState<HTMLDivElement | null>(null)
  const [selectedId, setSelectedId] = useState<string>()
  const [pinSelected, setPinSelected] = useState<{ id: string }>()
  const [locate, setLocate] = useState<LocateRequest>()
  const [reattachId, setReattachId] = useState<string>()
  const [reattachError, setReattachError] = useState('')
  const revision = useRef(0)
  const writing = useRef(false)
  const draftScope = useRef<string | undefined>(undefined)
  const pendingThread = useRef(initialThread)
  const pendingCorrection = useRef(requestedCorrection())
  const selectPin = useCallback((id: string) => {
    setSelectedId(id)
    setPinSelected({ id })
    setFeedbackOpen(true)
    setFeedbackFilters({ status: 'all', query: '' })
  }, [])
  const modeButton = useRef<HTMLButtonElement>(null)
  const feedbackButton = useRef<HTMLButtonElement>(null)
  const approvalButton = useRef<HTMLButtonElement>(null)
  const focusApproval = useCallback(() => approvalButton.current?.focus(), [])

  function closeFeedback() {
    setFeedbackOpen(false)
    feedbackButton.current?.focus()
  }

  const refreshReview = useCallback(() => {
    setFailure(undefined)
    setSyncError('')
    setRetry((attempt) => attempt + 1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let pending = false
    let stopped = false
    async function sync() {
      if (stopped || pending || writing.current) return
      pending = true
      const started = revision.current
      try {
        const data = await request<Review>(reviewPath, { token, signal: controller.signal })
        if (!controller.signal.aborted && started === revision.current && !writing.current) {
          setReview(data)
          draftScope.current = data.draftScope
          setSyncError('')
          if (pendingThread.current) {
            const thread = data.threads.find(({ id }) => id === pendingThread.current)
            pendingThread.current = null
            if (thread) {
              selectPin(thread.id)
              setLocate(threadLocation(thread, data.version?.id))
            } else {
              setFeedbackOpen(true)
            }
          }
          if (pendingCorrection.current) {
            const original = pendingCorrection.current
            pendingCorrection.current = null
            if (data.role === 'guest' && data.version && data.round?.state === 'open' && !data.readOnly) {
              setAction({ kind: 'correction', version: data.version.id, correctionFor: original })
            } else {
              setAnnouncement('A correction can be submitted when the current review is open.')
            }
          }
        }
      } catch (error) {
        if (controller.signal.aborted || started !== revision.current || writing.current) return
        if (error instanceof RequestError && [401, 403, 404, 423].includes(error.status)) {
          stopped = true
          if (draftScope.current) void forgetComment(draftScope.current).catch(() => {})
          draftScope.current = undefined
          setReview(undefined)
          setFailure({ status: error.status, message: error.message })
        } else {
          setSyncError(errorMessage(error))
        }
      } finally {
        pending = false
      }
    }
    void sync()
    const refreshVisible = () => { if (!document.hidden) void sync() }
    const timer = window.setInterval(refreshVisible, 5000)
    window.addEventListener('focus', refreshVisible)
    document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshVisible)
      document.removeEventListener('visibilitychange', refreshVisible)
    }
  }, [reviewPath, token, retry, selectPin])

  async function mutate(endpoint: string, method: string, body?: unknown, version = review?.version?.id) {
    if (writing.current) throw new Error('A change is being saved. Try again in a moment.')
    writing.current = true
    revision.current += 1
    try {
      const data = await request<{ id?: string; name?: string; threads?: Thread[]; workflow?: Workflow } | undefined>(
        path + endpoint, { method, body, token, versionId: version },
      )
      setReview((current) => current && data ? {
        ...current, threads: data.threads ?? current.threads,
        project: data.workflow ? { ...current.project, workflow: data.workflow } : current.project,
      } : current)
      refreshReview()
      return data
    } catch (error) {
      if (error instanceof RequestError && error.status === 409) refreshReview()
      if (error instanceof RequestError && (error.status === 401 || error.status === 423
        || (token !== undefined && error.status === 404 && error.message.includes('review link')))) {
        if (draftScope.current) void forgetComment(draftScope.current).catch(() => {})
        draftScope.current = undefined
        setReview(undefined)
        setFailure({ status: error.status, message: error.message })
      }
      throw error
    } finally {
      writing.current = false
    }
  }

  async function post(anchor: Anchor, body: string, { files }: AttachmentEdit,
    requestsChange: boolean, context: ReviewContext | undefined, idempotencyKey: string, correctionFor?: string) {
    const fields = { body, anchor, requestsChange, context, idempotencyKey, versionId: review?.version?.id, correctionFor }
    const data = await mutate('/comments', 'POST', commentPayload(fields, files))
    if (data?.id) selectPin(data.id)
  }

  async function reply(id: string, body: string, idempotencyKey: string) {
    await mutate('/comments/' + id + '/replies', 'POST', { body, idempotencyKey })
  }

  async function changeIdentity(credential?: string) {
    const savedScope = draftScope.current
    const result = await mutate(identityPath, credential ? 'POST' : 'DELETE', credential ? { credential } : undefined)
    if (savedScope) void forgetComment(savedScope).catch(() => {})
    setReview((current) => current?.google ? { ...current, draftScope: undefined, google: { ...current.google, name: result?.name } } : current)
  }

  async function updateStatus(id: string, status: Status) {
    await mutate('/comments/' + id, 'PATCH', { status })
  }

  async function approve(acknowledgeOpen: boolean, idempotencyKey: string) {
    if (action?.kind !== 'approve' || action.version !== review?.version?.id) throw new Error('The active review changed. Open the current review before approving.')
    const result = await mutate('/approve', 'POST', { versionId: action.version, acknowledgeOpen, idempotencyKey }, action.version)
    setAnnouncement(result?.workflow?.status === 'approved' ? 'Page approved.' : 'Review updated.')
  }

  async function confirmAction(body: string, idempotencyKey: string) {
    if (!action || action.version !== review?.version?.id) throw new Error('The active version changed. Open the latest version and try again.')
    const version = action.version
    if (action.kind === 'revoke') {
      await mutate('/approval/revoke', 'POST', { versionId: version, reason: body, idempotencyKey }, version)
      setAnnouncement('Approval revoked.')
    } else if (action.kind === 'post-launch') {
      await mutate('/change-requests', 'POST', { versionId: version, body, idempotencyKey }, version)
      setAnnouncement('Post-launch change requested.')
    } else if (action.kind === 'correction') {
      await post(null, body, { files: [], removeIds: [] }, false, undefined, idempotencyKey, action.correctionFor)
      setAnnouncement('Correction submitted.')
    }
  }

  async function editFeedback(commentId: string, replyId: string | null, body: string, changes?: AttachmentEdit) {
    const payload = changes ? commentPayload({ body, removedAttachmentIds: changes.removeIds }, changes.files) : { body }
    await mutate(messagePath(commentId, replyId) + (replyId ? '' : '/text'), 'PATCH', payload)
  }

  async function deleteFeedback(commentId: string, replyId: string | null) {
    await mutate(messagePath(commentId, replyId), 'DELETE')
    if (!replyId) {
      setSelectedId((selected) => selected === commentId ? undefined : selected)
      setPinSelected((selected) => selected?.id === commentId ? undefined : selected)
    }
  }

  async function reattach(anchor: Anchor, context?: ReviewContext) {
    if (!reattachId) return
    if (!anchor) {
      setReattachError('Choose a supported element in the preview to reattach this pin.')
      return
    }
    try {
      await mutate('/comments/' + reattachId + '/anchor', 'PATCH', { anchor, context })
      selectPin(reattachId)
      setReattachError('')
      setReattachId(undefined)
    } catch (error) {
      setReattachError(errorMessage(error))
    }
  }

  if (!review) {
    if (failure?.status === 423 && token) {
      return <ReviewAccessForm path={path + '/access'} token={token} onUnlocked={refreshReview} />
    }
    if (failure?.status === 401 && token === undefined) return <SignIn resume onSignIn={refreshReview} />
    return <main className="standalone"><Brand />
      {failure ? <>
        <h1>Review unavailable</h1>
        <p>{failure.message}</p>
        {onProjectOverview && <button className="button" onClick={onProjectOverview}>Project overview</button>}
        {token === undefined && <button className="button button-primary" onClick={onProjects}>Go to workspace</button>}
      </> : syncError ? <>
        <h1>Couldn’t load the review</h1>
        <Notice message={syncError} />
        <button className="button button-primary" onClick={refreshReview}>Try again</button>
      </> : <p role="status">Loading review…</p>}
    </main>
  }

  const { version, round } = review
  const isOwner = review.role === 'owner'
  const guest = !isOwner ? {
    name: review.google?.name ?? review.clientName ?? '', google: Boolean(review.google?.name),
    onGoogle: review.google ? () => setIdentifying(true) : undefined,
  } : undefined
  const { workflow } = review.project
  const historical = Boolean(versionId && versionId !== review.activeVersionId)
  const canManage = isOwner && !historical && !review.readOnly && Boolean(version && round)
  const canComment = Boolean(version && round && !historical && !review.readOnly && (isOwner || round.state === 'open'))
  const displayMode = canComment ? mode : 'browse'
  const availablePreview = Boolean(version?.available || (version?.legacy && !historical))
  const readyForDecision = Boolean(review.readyForDecision
    && !review.threads.some(({ requestsChange, status }) => requestsChange && status === 'open'))
  const showDecision = Boolean(guest && availablePreview && !historical && workflow.status !== 'approved'
    && (canComment || readyForDecision))
  const decisionCopy = showDecision && review.mandatoryOpen === 0 && review.optionalOpen > 0 && <p className="review-decision-copy">
    {review.optionalOpen} optional {review.optionalOpen === 1 ? 'comment' : 'comments'} open
  </p>
  const signoffCount = review.deviceSignoffs?.reduce((total, { count }) => total + count, 0) ?? 0
  const deviceSignoff = version?.available && canComment && review.canSignoff && token
    ? { pageId: projectId, token, onRecorded: refreshReview } : undefined
  const deadline = round?.dueAt && new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: round.timeZone,
  }).format(new Date(round.dueAt))

  function setReviewAction(kind: PendingAction['kind'], correctionFor?: string) {
    if (version) setAction({ kind, version: version.id, correctionFor })
  }

  function enterCommentMode() {
    setMode('comment')
    setFeedbackOpen(false)
    modeButton.current?.focus()
  }

  function browsePreview() {
    setMode('browse')
    setFeedbackOpen(false)
    if (phone && locate?.restoreViewport) setLocate(undefined)
  }

  function viewThread(thread: Thread) {
    const location = threadLocation(thread, version?.id)
    const restoreViewport = phone || Boolean(location.context && viewportForWidth(location.context.width) === 'Mobile')
    setSelectedId(thread.id)
    setPinSelected({ id: thread.id })
    setLocate({ ...location, restoreViewport })
    closeFeedback()
  }

  const reviewDetails = !phone && <section className="feedback-review-details" aria-label="Review details">
    <div className="review-workflow" role="status">
      {historical && version ? (version.status === 'closed' || version.status === 'draft'
        ? <span>{version.status === 'closed' ? 'Closed' : 'Draft'}</span> : <ReviewStatusBadge status={version.status} />)
        : <ReviewStatusBadge status={workflow.status} />}
      {!historical && workflow.approvedBy && <span>by {workflow.approvedBy}</span>}
    </div>
    {round && <p>Review{round.state !== 'open' && ` · ${roundStatus[round.state]}`}
      {deadline && <> · Due <time dateTime={round.dueAt!}>{deadline}</time> ({round.timeZone})</>}
    </p>}
    {signoffCount > 0 && <p>{signoffCount} viewport {signoffCount === 1 ? 'sign-off' : 'sign-offs'}</p>}
    <div className="feedback-review-actions">
      {isOwner && <button type="button" className="button button-small" aria-label="Share review" onClick={() => setSharing(true)}>
        <Link2 size={16} aria-hidden="true" />Share
      </button>}
      {guest && review.google && <button type="button" className="button button-small" onClick={() => setIdentifying(true)}>
        {review.google.name ? <BadgeCheck size={16} aria-hidden="true" /> : <UserRound size={16} aria-hidden="true" />}
        Client identity
      </button>}
      {review.canRevoke && !historical && review.deployedVersionId !== version?.id && workflow.status === 'approved' && availablePreview
        && <button type="button" className="button button-small" onClick={() => setReviewAction('revoke')}>Revoke approval</button>}
      {guest && review.deployed && !historical && <button type="button" className="button button-small" onClick={() => setReviewAction('post-launch')}>Request a post-launch change</button>}
      {deviceSignoff && <div className="feedback-device-signoff" ref={setDeviceSignoffHost} />}
    </div>
  </section>

  return <div className="review">
    {historical && <div className="review-banner" role="status">
      <span>You’re viewing {version ? versionLabel(version) : 'an earlier version'}. This review is read-only.</span>
      <a href={reviewHref()} className="button button-small">View latest version</a>
    </div>}
    {!historical && review.reminderDue && <div className="review-banner" role="status">This review deadline is approaching.</div>}
    {reattachId && <div className="review-banner" role="status">
      <span>Choose the new position for this pin.</span>
      <button className="button button-small" onClick={() => { setReattachError(''); setReattachId(undefined) }}>Cancel reattachment</button>
      {reattachError && <Notice message={reattachError} />}
    </div>}
    {announcement && <div className="review-banner" role="status">{announcement}</div>}
    {syncError && <div className="review-sync"><Notice message={syncError} /></div>}
    <main className="review-workspace" aria-label={review.project.name}>
      {availablePreview ? <PreviewStage key={review.project.preview.id + ':' + (review.draftScope ?? '')} preview={review.project.preview}
        versionId={version?.id} mode={displayMode} canComment={canComment} threads={review.threads} selectedId={selectedId}
        phone={phone} controlsHost={previewControlsHost}
        generalCommentHost={generalCommentHost} onOpenMobileGeneralComment={closeFeedback}
        deviceSignoff={deviceSignoff} deviceSignoffHost={deviceSignoffHost}
        locate={locate} guest={guest} draftScope={review.draftScope} reattaching={Boolean(reattachId)}
        onSave={post} onReattach={(anchor, context) => { void reattach(anchor, context) }}
        onSelect={selectPin} onAvailability={setAvailable} onViewport={setViewport} />
        : <div className="preview-empty" role="status">{version?.legacy ? 'A preserved preview is unavailable for this legacy version.'
          : 'This version does not have an available preview.'}</div>}
      <CommentsPanel open={feedbackOpen} onClose={closeFeedback} filters={feedbackFilters} onFiltersChange={setFeedbackFilters}
        reviewDetails={reviewDetails}
        generalCommentRef={phone && canComment && availablePreview ? setGeneralCommentHost : undefined}
        threads={review.threads} selectedId={selectedId} available={available} viewport={viewport} pinSelected={pinSelected}
        notes={isOwner && version ? { pageId: projectId, versionId: version.id } : undefined}
        canManage={canManage} canComment={canComment && availablePreview} guest={guest} apiPath={path} token={token}
        onView={availablePreview ? viewThread : undefined}
        onToggleThread={(id) => setSelectedId((current) => current === id ? undefined : id)}
        onReply={reply} onStatus={updateStatus} onEdit={editFeedback} onDelete={deleteFeedback}
        onCommentMode={enterCommentMode}
        onReattach={(thread) => { setReattachId(thread.id); setLocate(threadLocation(thread, version?.id)); setMode('comment'); closeFeedback() }}
        onCorrect={(thread) => setReviewAction('correction', thread.id)} onVersionLink={reviewHref}
        correctionLink={historical ? correctionHref : undefined} />
      {showDecision && readyForDecision && <ReviewResolutionToast key={round?.id} onDismiss={focusApproval} />}
    </main>
    <footer className="review-footer" role="region" aria-label="Review controls">
      <div className="review-bar" data-phone={phone || undefined}>
        <div className="review-identity">
          {isOwner
            ? <button className="icon-button" aria-label="Back to projects" title="Back to projects" onClick={onProjects}>
              <ArrowLeft size={19} aria-hidden="true" />
            </button>
            : onProjectOverview ? <button className="icon-button" aria-label="Project overview" title="Project overview" onClick={onProjectOverview}>
              <ArrowLeft size={19} aria-hidden="true" />
            </button> : null}
          <div className="review-title">
            <h1 title={review.project.name}>{review.project.name}</h1>
            {!historical && (workflow.status === 'approved' || workflow.status === 'changes_requested') && <span className="review-current-status" role="status">
              <ReviewStatusBadge status={workflow.status} />
            </span>}
          </div>
          {availablePreview && !phone && <div className="review-preview-tools" ref={setPreviewControlsHost} />}
        </div>
        <div className="review-mode segments" role="group" aria-label="Review mode">
          <button aria-label="Browse" title="Browse" aria-pressed={displayMode === 'browse'} onClick={browsePreview}>
            <MousePointer2 size={15} aria-hidden="true" /><span>Browse</span>
          </button>
          <button ref={modeButton} aria-label="Comment" title="Comment" disabled={!canComment || !availablePreview} aria-pressed={displayMode === 'comment'}
            onClick={() => setMode('comment')}>
            <PencilLine size={15} aria-hidden="true" /><span>Comment</span>
          </button>
        </div>
        <div className="review-actions">
          <div className="review-feedback-actions">
            {availablePreview && canComment && !phone && <div className="review-general-comment" ref={setGeneralCommentHost} />}
            {isOwner && <NotificationBell onOpenReview={onOpenReview} />}
            <button className="button button-small feedback-toggle" ref={feedbackButton} aria-expanded={feedbackOpen}
              aria-controls="feedback-panel" aria-label="Feedback" onClick={() => feedbackOpen ? closeFeedback() : setFeedbackOpen(true)}>
              <MessageCircle size={17} aria-hidden="true" /><span className="feedback-label">Feedback</span>
              {review.threads.length > 0 && <span className="feedback-count" aria-hidden="true">{review.threads.length}</span>}
            </button>
          </div>
          {showDecision && <section className="review-decision" aria-label="Page approval">
            <ApprovalButton buttonRef={approvalButton} canApprove={review.canApprove} requiredCount={review.mandatoryOpen}
              onApprove={() => setReviewAction('approve')} />
            {!phone && decisionCopy}
          </section>}
        </div>
        {phone && decisionCopy}
      </div>
    </footer>
    {action?.kind === 'approve' && guest && <ApprovalDialog project={review.project.name} author={review.google?.name || 'Client reviewer'}
      optionalOpen={review.optionalOpen}
      onApprove={approve} onClose={() => setAction(undefined)} />}
    {action && action.kind !== 'approve' && <ReviewActionDialog action={action.kind}
      onConfirm={confirmAction} onClose={() => setAction(undefined)} />}
    {identifying && review.google && token && <GoogleIdentityDialog path={path + identityPath} token={token}
      clientId={review.google.clientId} name={review.google.name} onChange={changeIdentity} onClose={() => setIdentifying(false)} />}
    {sharing && isOwner && <ShareDialog project={review.project} token={shareToken} onClose={() => setSharing(false)} onUpdate={(nextToken) => {
      revision.current += 1
      onShareToken(nextToken)
      setReview((current) => current && ({
        ...current, project: { ...current.project, activeShare: Boolean(nextToken) },
      }))
    }} />}
  </div>
}
