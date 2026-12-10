import type { Ref } from 'react'
import { ArrowLeft, MessageCircle, MousePointer2, PencilLine } from 'lucide-react'
import type { Mode, Review } from '../../../../shared/review.ts'
import { NotificationBell } from '../../dashboard/NotificationBell.tsx'
import type { OpenReview } from '../../dashboard/ActivityList.tsx'
import { ApprovalButton } from '../ApprovalButton.tsx'
import { ReviewStatusBadge } from '../ReviewStatusBadge.tsx'

export function ReviewToolbar({
  review, historical, phone, mode, canComment, availablePreview, feedbackOpen, showDecision,
  modeButton, feedbackButton, approvalButton, previewControlsHost, generalCommentHost,
  onProjects, onProjectOverview, onOpenReview, onBrowse, onComment, onToggleFeedback, onApprove,
}: {
  review: Review
  historical: boolean
  phone: boolean
  mode: Mode
  canComment: boolean
  availablePreview: boolean
  feedbackOpen: boolean
  showDecision: boolean
  modeButton: Ref<HTMLButtonElement>
  feedbackButton: Ref<HTMLButtonElement>
  approvalButton: Ref<HTMLButtonElement>
  previewControlsHost: Ref<HTMLDivElement>
  generalCommentHost: Ref<HTMLDivElement>
  onProjects: () => void
  onProjectOverview?: () => void
  onOpenReview: OpenReview
  onBrowse: () => void
  onComment: () => void
  onToggleFeedback: () => void
  onApprove: () => void
}) {
  const { project, threads, optionalOpen, mandatoryOpen } = review
  const isOwner = review.role === 'owner'
  const goBack = isOwner ? onProjects : onProjectOverview
  const backLabel = isOwner ? 'Back to projects' : 'Project overview'
  const showStatus = !historical && (project.workflow.status === 'approved' || project.workflow.status === 'changes_requested')
  const decisionCopy = showDecision && mandatoryOpen === 0 && optionalOpen > 0 && (
    <p className="review-decision-copy text-center text-[12px] text-muted [overflow-wrap:anywhere]">
      {optionalOpen} optional {optionalOpen === 1 ? 'comment' : 'comments'} open
    </p>
  )

  return <footer className="review-footer relative z-[4] shrink-0 border-t border-line bg-white pb-[env(safe-area-inset-bottom,0px)] shadow-toolbar"
    role="region" aria-label="Review controls">
    <div className="review-bar grid min-h-[52px] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-[7px] px-3 py-[7px]"
      data-phone={phone || undefined}>
      <div className="review-identity flex min-w-0 items-center gap-[9px]">
        {goBack && <button className="icon-button" aria-label={backLabel} title={backLabel} onClick={goBack}>
          <ArrowLeft size={19} aria-hidden="true" />
        </button>}
        <div className="review-title min-w-0">
          <h1 className="truncate text-[15px] leading-[1.35] font-semibold tracking-tight text-ink" title={project.name}>{project.name}</h1>
          {showStatus && <span className="review-current-status block" role="status">
            <ReviewStatusBadge status={project.workflow.status} />
          </span>}
        </div>
        {availablePreview && !phone && <div className="review-preview-tools flex-none" ref={previewControlsHost} />}
      </div>
      <div className="review-mode segments" role="group" aria-label="Review mode">
        <button aria-label="Browse" title="Browse" aria-pressed={mode === 'browse'} onClick={onBrowse}>
          <MousePointer2 size={15} aria-hidden="true" /><span>Browse</span>
        </button>
        <button ref={modeButton} aria-label="Comment" title="Comment" disabled={!canComment || !availablePreview}
          aria-pressed={mode === 'comment'} onClick={onComment}>
          <PencilLine size={15} aria-hidden="true" /><span>Comment</span>
        </button>
      </div>
      <div className="review-actions grid min-w-0 grid-flow-col items-center gap-x-(--review-action-gap) justify-self-end">
        <div className="review-feedback-actions flex items-center justify-end gap-(--review-action-gap)">
          {availablePreview && canComment && !phone && <div className="review-general-comment empty:hidden" ref={generalCommentHost} />}
          {isOwner && <NotificationBell onOpenReview={onOpenReview} />}
          <button className="button button-small feedback-toggle" ref={feedbackButton} aria-expanded={feedbackOpen}
            aria-controls="feedback-panel" aria-label="Feedback" onClick={onToggleFeedback}>
            <MessageCircle size={17} aria-hidden="true" /><span className="feedback-label">Feedback</span>
            {threads.length > 0 && <span className="feedback-count min-w-[18px] rounded-control bg-surface-raised px-1 py-px text-center text-[10px] text-muted tabular-nums"
              aria-hidden="true">{threads.length}</span>}
          </button>
        </div>
        {showDecision && <section className="review-decision grid place-items-center" aria-label="Page approval">
          <ApprovalButton buttonRef={approvalButton} canApprove={review.canApprove} requiredCount={mandatoryOpen} onApprove={onApprove} />
          {!phone && decisionCopy}
        </section>}
      </div>
      {phone && decisionCopy}
    </div>
  </footer>
}
