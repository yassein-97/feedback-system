export const operationalStatuses = {
  draft: 'Draft', awaiting_review: 'Awaiting review', overdue: 'Overdue', in_revision: 'In revision',
  awaiting_rereview: 'Awaiting re-review', approved: 'Approved', approved_not_deployed: 'Approved, awaiting deployment',
} as const

export type OperationalStatus = keyof typeof operationalStatuses
export type ReviewReportPage = {
  id: string
  name: string
  portfolioId: string
  portfolioName: string
  owner: string
  clientName: string | null
  createdAt: string
  reviewSentAt: string | null
  dueAt: string | null
  status: OperationalStatus
  mandatoryComments: number
  captureFailedAt: string | null
  aging: boolean
}

export type Metric = { value: number | null; sampleSize: number }
export type ReviewReport = {
  pages: ReviewReportPage[]
  counts: Record<OperationalStatus, number> & { active: number }
  options: { portfolios: { id: string; name: string }[]; owners: string[]; clients: string[] }
  period: { from: string | null; to: string | null }
  metrics: { approvalHours: Metric; revisionHours: Metric; revisionRounds: Metric; firstRoundRate: Metric }
  tasksAvailable: boolean
}

export type AuditEvent = {
  id: string
  action: string
  actor: string
  role: string
  occurredAt: string
  portfolioId: string | null
  pageId: string | null
  pageName: string | null
  pageDeleted: boolean
  versionId: string | null
  roundId: string | null
  targetId: string
  before: string | null
  after: string | null
  correlationId: string
}

export type AuditLog = {
  items: AuditEvent[]
  next: { at: string; id: string } | null
  pages: { id: string; name: string }[]
  actions: string[]
}
