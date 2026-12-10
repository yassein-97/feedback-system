import { CircleCheck, Clock3, PencilLine } from 'lucide-react'
import { reviewStatuses } from '../../../shared/workflow.ts'
import type { ReviewStatus } from '../../../shared/workflow.ts'

export function ReviewStatusBadge({ status }: { status: ReviewStatus }) {
  const Icon = status === 'approved' ? CircleCheck : status === 'changes_requested' ? PencilLine : Clock3
  const colors = status === 'approved' ? 'bg-primary-soft text-[var(--success)]'
    : status === 'changes_requested' ? 'bg-[#fffbeb] text-[#92400e]' : 'bg-surface-raised text-muted'
  return <span className={`review-status-chip review-status-${status} inline-flex w-fit min-w-0 items-center gap-1 rounded-control px-1.5 py-0.5 text-left text-[11px] font-semibold ${colors}`}>
    <Icon size={13} aria-hidden="true" />{reviewStatuses[status]}
  </span>
}
