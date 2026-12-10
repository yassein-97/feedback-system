import type { ReviewStatus } from './workflow.ts'

export type ProjectType = 'single' | 'multiple' | 'website'

export type Portfolio = {
  id: string
  name: string
  clientName: string | null
  createdAt: string
  cancelledAt: string | null
  activeShare: boolean
  type: ProjectType
}

export type PortfolioPage = {
  id: string
  name: string
  createdAt: string
  reviewStatus: ReviewStatus
  versionNumber: number | null
  versionName: string | null
  commentCount: number
  openComments: number
  hasThumbnail: boolean
  pathLabel?: string
}

export type PortfolioReview = {
  name: string
  clientName: string | null
  pages: PortfolioPage[]
  approvedPages: number
  deployedPages: number
}
