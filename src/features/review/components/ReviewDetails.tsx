import type { Ref } from 'react'
import { BadgeCheck, Link2, UserRound } from 'lucide-react'
import type { Review } from '../../../../shared/review.ts'
import { ReviewStatusBadge } from '../ReviewStatusBadge.tsx'

const roundStatus = { paused: 'Paused', submitted: 'Changes submitted', approved: 'Approved', closed: 'Closed', overdue: 'Overdue' }

export function ReviewDetails({ review, historical, availablePreview, signoffHost, onShare, onIdentify, onRevoke, onRequestChange }: {
  review: Review
  historical: boolean
  availablePreview: boolean
  signoffHost?: Ref<HTMLDivElement>
  onShare: () => void
  onIdentify: () => void
  onRevoke: () => void
  onRequestChange: () => void
}) {
  const { round, version, project: { workflow } } = review
  const isOwner = review.role === 'owner'
  const signoffCount = review.deviceSignoffs?.reduce((total, { count }) => total + count, 0) ?? 0
  const deadline = round?.dueAt && new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: round.timeZone,
  }).format(new Date(round.dueAt))
  const archivedStatus = historical ? version?.status : undefined
  const canRevoke = review.canRevoke && !historical && review.deployedVersionId !== version?.id
    && workflow.status === 'approved' && availablePreview

  return <section className="feedback-review-details mb-2.5 grid gap-2 rounded-panel border border-solid border-line bg-white p-3 text-xs text-muted"
    aria-label="Review details">
    <div className="review-workflow flex min-w-0 flex-wrap items-center gap-2 text-muted [overflow-wrap:anywhere]" role="status">
      {archivedStatus === 'closed' || archivedStatus === 'draft'
        ? <span>{archivedStatus === 'closed' ? 'Closed' : 'Draft'}</span>
        : <ReviewStatusBadge status={archivedStatus ?? workflow.status} />}
      {!historical && workflow.approvedBy && <span>by {workflow.approvedBy}</span>}
    </div>
    {round && <p>Review{round.state !== 'open' && ` · ${roundStatus[round.state]}`}
      {deadline && <> · Due <time dateTime={round.dueAt!}>{deadline}</time> ({round.timeZone})</>}
    </p>}
    {signoffCount > 0 && <p>{signoffCount} viewport {signoffCount === 1 ? 'sign-off' : 'sign-offs'}</p>}
    <div className="feedback-review-actions flex flex-wrap items-center gap-1.5">
      {isOwner && <button type="button" className="button button-small" aria-label="Share review" onClick={onShare}>
        <Link2 size={16} aria-hidden="true" />Share
      </button>}
      {!isOwner && review.google && <button type="button" className="button button-small" onClick={onIdentify}>
        {review.google.name ? <BadgeCheck size={16} aria-hidden="true" /> : <UserRound size={16} aria-hidden="true" />}
        Client identity
      </button>}
      {canRevoke && <button type="button" className="button button-small" onClick={onRevoke}>Revoke approval</button>}
      {!isOwner && review.deployed && !historical && <button type="button" className="button button-small" onClick={onRequestChange}>
        Request a post-launch change
      </button>}
      {signoffHost && <div className="feedback-device-signoff flex flex-wrap items-center gap-1.5" ref={signoffHost} />}
    </div>
  </section>
}
