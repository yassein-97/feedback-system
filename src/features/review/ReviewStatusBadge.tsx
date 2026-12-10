import { CircleCheck, Clock3, PencilLine } from 'lucide-react'
import { reviewStatuses } from '../../../shared/workflow.ts'
import type { ReviewStatus } from '../../../shared/workflow.ts'
import './workflow.css'

export function ReviewStatusBadge({ status }: { status: ReviewStatus }) {
  const Icon = status === 'approved' ? CircleCheck : status === 'changes_requested' ? PencilLine : Clock3
  return <span className={'review-status-chip review-status-' + status}>
    <Icon size={13} aria-hidden="true" />{reviewStatuses[status]}
  </span>
}
