import type { Attachment } from './attachments.ts'
import type { Workflow } from './workflow.ts'

export const limits = { name: 60, project: 100, message: 3000, element: 128 }
export const elementIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/

export type Anchor = { elementId: string; x: number; y: number; selector?: string; fingerprint?: string; stable?: boolean } | null
export type ReviewContext = {
  width: number; height: number; scrollX: number; scrollY: number
  fragment?: string
  query?: { lang?: string; theme?: 'light' | 'dark' | 'system'; dir?: 'ltr' | 'rtl' }
  browser?: 'Chromium' | 'Firefox' | 'Safari' | 'Edge'
  os?: 'Android' | 'iOS' | 'Windows' | 'macOS' | 'Linux' | 'ChromeOS'
}
export type Mode = 'browse' | 'comment'
export type Status = 'open' | 'resolved'
export type Preview = { id: string; name: string; path: string; sourceUrl?: string; isolated?: boolean; embeddedForms?: boolean }
export type ReviewVersion = {
  id: string; number: number; name: string; author: string; createdAt: string; activatedAt: string | null
  summary: string; status: 'draft' | 'awaiting_review' | 'changes_requested' | 'approved' | 'closed'
  available: boolean; legacy: boolean; commentCount: number
  legacyApprovedAt?: string | null; legacyApprovedBy?: string | null
}
export type ReviewRound = {
  id: string; number: number; state: 'open' | 'paused' | 'submitted' | 'approved' | 'closed' | 'overdue'
  dueAt: string | null; timeZone: string; sentAt: string | null
}
export type Project = {
  id: string
  name: string
  createdAt: string
  portfolioId: string
  archivedAt: string | null
  activeVersionId: string | null
  preview: Preview
  activeShare: boolean
  commentCount: number
  openCommentCount: number
  workflow: Workflow
  thumbnailUrl?: string
}
export type Message = {
  id: string
  author: string
  owner: boolean
  google: boolean
  body: string
  createdAt: string
  editedAt: string | null
  canEdit: boolean
  canDelete: boolean
}
export type Thread = Message & {
  number: number
  status: Status
  requestsChange: boolean
  anchor: Anchor
  context?: ReviewContext
  anchorContext?: ReviewContext
  originVersionId?: string
  mandatory?: boolean
  carried?: boolean
  reattached?: boolean
  scope?: 'in_scope' | 'out_of_scope' | 'clarification' | null
  canCorrect?: boolean
  correctionFor?: string | null
  replies: Message[]
  attachments: Attachment[]
}
export type Review = {
  project: Pick<Project, 'id' | 'name' | 'preview' | 'activeShare' | 'workflow'>
  role: 'owner' | 'guest'
  clientName?: string
  google?: { clientId: string; name?: string }
  threads: Thread[]
  version?: ReviewVersion
  activeVersionId?: string | null
  versions: ReviewVersion[]
  round?: ReviewRound
  readOnly: boolean
  canApprove: boolean
  canSignoff: boolean
  readyForDecision?: boolean
  canRevoke?: boolean
  draftScope?: string
  approvalProgress?: { count: number; required: number }
  deviceSignoffs?: { width: number; height: number; count: number }[]
  deployed: boolean
  deployedVersionId?: string | null
  revisionLimit?: number | null
  reminderHours?: number | null
  reminderDue?: boolean
  mandatoryOpen: number
  optionalOpen: number
  portfolioId?: string
  changeRequests?: { id: string; body: string; createdAt: string; draftVersionId: string }[]
}

