export const reviewStatuses = {
  awaiting_review: 'Awaiting Review',
  changes_requested: 'Changes Requested',
  approved: 'Approved',
} as const

export type ReviewStatus = keyof typeof reviewStatuses
export type Workflow = { status: ReviewStatus; hasRevisions: boolean; approvedAt: string | null; approvedBy: string | null }

export type ClientActivity = {
  id: number
  projectId: string
  projectName: string
  commentId: string | null
  kind: 'comment' | 'reply' | 'approval'
  author: string
  createdAt: string
  read: boolean
}

export type Notifications = { items: ClientActivity[]; unread: number }
export type ProductionPeriod = { start: string; count: number }
export type Analytics = {
  total: number
  createdThisWeek: number
  createdThisMonth: number
  status: Record<ReviewStatus, number>
  comments: { total: number; resolved: number; unresolved: number }
  averageApprovalHours: number | null
  averageRevisions: number | null
  approvalRate: number | null
  activity: ClientActivity[]
  weekly: ProductionPeriod[]
  monthly: ProductionPeriod[]
}
