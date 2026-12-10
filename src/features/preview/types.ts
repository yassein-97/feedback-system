import type { Anchor, ReviewContext } from '../../../shared/review.ts'
import type { DraftSelection } from './overlay.ts'

export type LocateRequest = { anchor: Anchor; context?: ReviewContext; reference?: boolean; restoreViewport?: boolean }
export type PreviewDraft = { id: string; selection: DraftSelection }
export type PreviewLoadState = 'loading' | 'ready' | 'unavailable'
