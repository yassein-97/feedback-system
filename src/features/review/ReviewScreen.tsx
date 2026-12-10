import { useCallback, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { phoneViewportQuery, viewportForWidth } from '../../../shared/review-context.ts'
import type { Anchor, Mode, Review, ReviewContext, Status, Thread } from '../../../shared/review.ts'
import { errorMessage } from '../../shared/api/client.ts'
import { Notice } from '../../shared/ui/index.ts'
import { PreviewStage } from '../preview/PreviewStage.tsx'
import type { LocateRequest } from '../preview/PreviewStage.tsx'
import { CommentsPanel } from './components/CommentsPanel.tsx'
import type { FeedbackFilters } from './components/CommentsPanel.tsx'
import type { AttachmentEdit } from './Attachments.tsx'
import { ShareDialog } from '../sharing/ShareDialog.tsx'
import { GoogleIdentityDialog } from './GoogleIdentityDialog.tsx'
import { ApprovalDialog } from './ApprovalDialog.tsx'
import { ReviewResolutionToast } from './ReviewResolutionToast.tsx'
import { ReviewActionDialog } from './ReviewActionDialog.tsx'
import type { ActionKind } from './ReviewActionDialog.tsx'
import { versionLabel } from './version-label.ts'
import { ReviewDetails } from './components/ReviewDetails.tsx'
import { ReviewEntry } from './components/ReviewEntry.tsx'
import { ReviewToolbar } from './components/ReviewToolbar.tsx'
import { identityPath, useReviewData } from './hooks/useReviewData.ts'
import { correctionHref, requestedCorrection, reviewHref } from './review-links.ts'
import type { OpenReview } from '../dashboard/ActivityList.tsx'
import './review.css'

function subscribeToPhoneViewport(onChange: () => void) {
  const query = window.matchMedia(phoneViewportQuery)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

function isPhoneViewport() {
  return window.matchMedia(phoneViewportQuery).matches
}

function messagePath(commentId: string, replyId?: string | null) {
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

function threadLocation(thread: Thread, version?: string): LocateRequest {
  // A carried pin is a reference to the original version until it is reattached.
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
  const [mode, setMode] = useState<Mode>('comment')
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [feedbackFilters, setFeedbackFilters] = useState<FeedbackFilters>({ status: 'all', query: '' })
  const [sharing, setSharing] = useState(false)
  const [identifying, setIdentifying] = useState(false)
  const [action, setAction] = useState<PendingAction>()
  const [announcement, setAnnouncement] = useState('')
  const phone = useSyncExternalStore(subscribeToPhoneViewport, isPhoneViewport)
  const [available, setAvailable] = useState(() => new Set<string>())
  const [viewport, setViewport] = useState<{ width: number; height: number }>()
  const [previewControlsHost, setPreviewControlsHost] = useState<HTMLDivElement | null>(null)
  const [generalCommentHost, setGeneralCommentHost] = useState<HTMLDivElement | null>(null)
  const [deviceSignoffHost, setDeviceSignoffHost] = useState<HTMLDivElement | null>(null)
  const [selectedId, setSelectedId] = useState<string>()
  const [pinSelected, setPinSelected] = useState<{ id: string }>()
  const [locate, setLocate] = useState<LocateRequest>()
  const [reattachId, setReattachId] = useState<string>()
  const [reattachError, setReattachError] = useState('')
  const [initialRequest] = useState(() => ({ thread: initialThread, correction: requestedCorrection() }))
  const pendingRoute = useRef<typeof initialRequest | null>(initialRequest)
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

  const handleReviewLoaded = useCallback((data: Review) => {
    const pending = pendingRoute.current
    if (!pending) return
    // Consume URL actions once so background refreshes don't reopen the panel or dialog.
    pendingRoute.current = null
    if (pending.thread) {
      const thread = data.threads.find(({ id }) => id === pending.thread)
      if (thread) {
        selectPin(thread.id)
        setLocate(threadLocation(thread, data.version?.id))
      } else {
        setFeedbackOpen(true)
      }
    }
    if (pending.correction) {
      if (data.role === 'guest' && data.version && data.round?.state === 'open' && !data.readOnly) {
        setAction({ kind: 'correction', version: data.version.id, correctionFor: pending.correction })
      } else {
        setAnnouncement('A correction can be submitted when the current review is open.')
      }
    }
  }, [selectPin])
  const { review, failure, syncError, refresh: refreshReview, mutate, changeIdentity, updateShare } = useReviewData({
    path, versionId, token, onLoaded: handleReviewLoaded,
  })

  async function post(anchor: Anchor, body: string, { files }: AttachmentEdit,
    requestsChange: boolean, context: ReviewContext | undefined, idempotencyKey: string, correctionFor?: string) {
    const fields = { body, anchor, requestsChange, context, idempotencyKey, versionId: review?.version?.id, correctionFor }
    const data = await mutate('/comments', 'POST', commentPayload(fields, files))
    if (data?.id) selectPin(data.id)
  }

  async function reply(id: string, body: string, idempotencyKey: string) {
    await mutate(messagePath(id) + '/replies', 'POST', { body, idempotencyKey })
  }

  async function updateStatus(id: string, status: Status) {
    await mutate(messagePath(id), 'PATCH', { status })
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
      await mutate(messagePath(reattachId) + '/anchor', 'PATCH', { anchor, context })
      selectPin(reattachId)
      setReattachError('')
      setReattachId(undefined)
    } catch (error) {
      setReattachError(errorMessage(error))
    }
  }

  if (!review) {
    return <ReviewEntry path={path} token={token} failure={failure} syncError={syncError} onRetry={refreshReview}
      onProjects={onProjects} onProjectOverview={onProjectOverview} />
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
  const deviceSignoff = version?.available && canComment && review.canSignoff && token
    ? { pageId: projectId, token, onRecorded: refreshReview } : undefined

  function setReviewAction(kind: PendingAction['kind'], correctionFor?: string) {
    // Bind the dialog to the version the reviewer saw when opening it.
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

  const reviewDetails = !phone && <ReviewDetails review={review} historical={historical} availablePreview={availablePreview}
    signoffHost={deviceSignoff ? setDeviceSignoffHost : undefined} onShare={() => setSharing(true)}
    onIdentify={() => setIdentifying(true)} onRevoke={() => setReviewAction('revoke')}
    onRequestChange={() => setReviewAction('post-launch')} />

  return <div className="review flex h-dvh flex-col overflow-hidden">
    {historical && <ReviewBanner>
      <span>You’re viewing {version ? versionLabel(version) : 'an earlier version'}. This review is read-only.</span>
      <a href={reviewHref()} className="button button-small">View latest version</a>
    </ReviewBanner>}
    {!historical && review.reminderDue && <ReviewBanner>This review deadline is approaching.</ReviewBanner>}
    {reattachId && <ReviewBanner>
      <span>Choose the new position for this pin.</span>
      <button className="button button-small" onClick={() => { setReattachError(''); setReattachId(undefined) }}>Cancel reattachment</button>
      {reattachError && <Notice message={reattachError} />}
    </ReviewBanner>}
    {announcement && <ReviewBanner>{announcement}</ReviewBanner>}
    {syncError && <div className="review-sync shrink-0 p-2"><Notice message={syncError} /></div>}
    <main className="review-workspace relative flex min-h-0 min-w-0 flex-1" aria-label={review.project.name}>
      {availablePreview ? <PreviewStage key={review.project.preview.id + ':' + (review.draftScope ?? '')} preview={review.project.preview}
        versionId={version?.id} mode={displayMode} canComment={canComment} threads={review.threads} selectedId={selectedId}
        phone={phone} controlsHost={previewControlsHost}
        generalCommentHost={generalCommentHost} onOpenMobileGeneralComment={closeFeedback}
        deviceSignoff={deviceSignoff} deviceSignoffHost={deviceSignoffHost}
        locate={locate} guest={guest} draftScope={review.draftScope} reattaching={Boolean(reattachId)}
        onSave={post} onReattach={(anchor, context) => { void reattach(anchor, context) }}
        onSelect={selectPin} onAvailability={setAvailable} onViewport={setViewport} />
        : <div className="preview-empty grid flex-1 place-content-center p-4 text-center text-muted" role="status">{version?.legacy ? 'A preserved preview is unavailable for this legacy version.'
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
    <ReviewToolbar review={review} historical={historical} phone={phone} mode={displayMode}
      canComment={canComment} availablePreview={availablePreview} feedbackOpen={feedbackOpen} showDecision={showDecision}
      modeButton={modeButton} feedbackButton={feedbackButton} approvalButton={approvalButton}
      previewControlsHost={setPreviewControlsHost} generalCommentHost={setGeneralCommentHost}
      onProjects={onProjects} onProjectOverview={onProjectOverview} onOpenReview={onOpenReview}
      onBrowse={browsePreview} onComment={() => setMode('comment')}
      onToggleFeedback={() => feedbackOpen ? closeFeedback() : setFeedbackOpen(true)}
      onApprove={() => setReviewAction('approve')} />
    {action?.kind === 'approve' && guest && <ApprovalDialog project={review.project.name} author={review.google?.name || 'Client reviewer'}
      optionalOpen={review.optionalOpen}
      onApprove={approve} onClose={() => setAction(undefined)} />}
    {action && action.kind !== 'approve' && <ReviewActionDialog action={action.kind}
      onConfirm={confirmAction} onClose={() => setAction(undefined)} />}
    {identifying && review.google && token && <GoogleIdentityDialog path={path + identityPath} token={token}
      clientId={review.google.clientId} name={review.google.name} onChange={changeIdentity} onClose={() => setIdentifying(false)} />}
    {sharing && isOwner && <ShareDialog project={review.project} token={shareToken} onClose={() => setSharing(false)} onUpdate={(nextToken) => {
      onShareToken(nextToken)
      updateShare(Boolean(nextToken))
    }} />}
  </div>
}

function ReviewBanner({ children }: { children: ReactNode }) {
  return <div className="review-banner flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-[5px] border-b border-line bg-surface-raised px-4 py-[7px] text-[12px] text-ink"
    role="status">{children}</div>
}
