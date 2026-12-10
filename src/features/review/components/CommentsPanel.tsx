import { useEffect, useRef, type ReactNode, type Ref } from 'react'
import { MapPin, MessageCircle, X } from 'lucide-react'
import type { Status, Thread } from '../../../../shared/review.ts'
import { SearchField } from '../../../shared/ui/index.ts'
import type { FeedbackAuthor } from '../MessageForm.tsx'
import { FeedbackThread, type FeedbackThreadActions } from './FeedbackThread.tsx'

export type FeedbackFilters = { status: 'all' | Status; query: string }

export function CommentsPanel({
  reviewDetails, open, onClose, filters, onFiltersChange, threads, available, viewport, selectedId, pinSelected,
  canManage, canComment, guest, apiPath, token, onCommentMode, notes, generalCommentRef, ...threadActions
}: {
  open: boolean
  onClose: () => void
  reviewDetails?: ReactNode
  generalCommentRef?: Ref<HTMLDivElement>
  filters: FeedbackFilters
  onFiltersChange: (filters: FeedbackFilters) => void
  threads: Thread[]
  available: Set<string>
  selectedId?: string
  pinSelected?: { id: string }
  viewport?: { width: number; height: number }
  canManage: boolean
  canComment: boolean
  guest?: FeedbackAuthor
  apiPath: string
  token?: string
  notes?: { pageId: string; versionId: string }
  onCommentMode: () => void
} & FeedbackThreadActions) {
  const pinHeading = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const term = filters.query.trim().toLowerCase()
  const shown = threads.filter((thread) => {
    if (filters.status !== 'all' && thread.status !== filters.status) return false
    return !term || [thread, ...thread.replies].some((item) =>
      item.body.toLowerCase().includes(term) || item.author.toLowerCase().includes(term))
  })
  const openCount = threads.filter((thread) => thread.status === 'open').length
  const counts = {
    all: threads.length,
    open: openCount,
    resolved: threads.length - openCount,
  }

  useEffect(() => {
    if (!open) return
    const target = pinHeading.current ?? closeButton.current
    target?.scrollIntoView({ block: 'nearest' })
    target?.focus({ preventScroll: true })
  }, [open, pinSelected])

  return <aside id="feedback-panel" className="comments-panel absolute inset-y-0 right-0 z-[2] flex min-h-0 w-[min(390px,100%)] flex-col border-l border-line bg-white shadow-float" aria-labelledby="comments-heading" hidden={!open}
    onKeyDown={(event) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.currentTarget.querySelector('dialog[open]')) {
        event.preventDefault()
        onClose()
      }
    }}>
    <header className="comments-header flex flex-wrap items-center gap-2 px-3 pt-3 pb-2.5">
      <div className="comments-title flex items-center gap-2 text-ink"><MessageCircle size={19} aria-hidden="true" />
        <h2 id="comments-heading" className="text-[18px] leading-6 font-semibold tracking-tight">Feedback</h2><span className="min-w-5 rounded-control bg-surface-raised px-[5px] py-[3px] text-center text-[10px] leading-[1.2] font-bold text-muted tabular-nums">{threads.length}</span></div>
      <div className="comments-header-actions ml-auto flex items-center gap-1.5">
        {canComment && <button className="button button-small" onClick={onCommentMode}>
          <MapPin size={15} aria-hidden="true" />Add comment
        </button>}
        {generalCommentRef && <div className="comments-general-comment empty:hidden" ref={generalCommentRef} />}
        <button ref={closeButton} className="icon-button" aria-label="Close feedback" title="Close feedback" onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
    </header>
    {threads.length > 0 && <div className="feedback-search px-3 pb-[9px]">
      <SearchField label="Search feedback" value={filters.query}
        onChange={(query) => onFiltersChange({ ...filters, query })} />
    </div>}
    <div className="filters flex gap-1 border-b border-line px-3" role="group" aria-label="Filter feedback">
      {(['all', 'open', 'resolved'] as const).map((value) => (
        <button key={value} aria-pressed={value === filters.status}
          className="-mb-px border-0 border-b-2 border-transparent bg-transparent px-2 py-[7px] text-[12px] font-[650] text-muted transition-colors duration-[160ms] hover:text-[var(--selection)] aria-pressed:border-[var(--selection)] aria-pressed:text-[var(--selection)]"
          onClick={() => onFiltersChange({ ...filters, status: value })}>
          {value[0].toUpperCase() + value.slice(1)} <span className="ml-0.5 text-[10px] text-muted tabular-nums">{counts[value]}</span>
        </button>
      ))}
    </div>
    <div className="comments-content min-h-0 flex-1 overflow-y-auto overscroll-contain bg-surface p-3">
      {reviewDetails}
      {!shown.length && <>
        <EmptyFeedback title={threads.length ? 'No matching feedback' : 'No feedback yet'}>
          {threads.length ? 'Try a different search or status filter.'
            : canComment ? 'Click a page element in Comment mode to start a thread.' : 'Feedback for this review will appear here.'}
        </EmptyFeedback>
        {threads.length > 0 && <div className="feedback-reset flex justify-center"><button className="button button-small"
          onClick={() => onFiltersChange({ status: 'all', query: '' })}>Reset filters</button></div>}
      </>}
      <ol className="threads m-0 grid list-none gap-2 p-0">
        {shown.map((thread) => <FeedbackThread key={thread.id} thread={thread} selected={selectedId === thread.id}
          anchorAvailable={available.has(thread.id)} viewport={viewport} canManage={canManage} canComment={canComment}
          guest={guest} apiPath={apiPath} token={token} notes={notes}
          disclosureRef={pinSelected?.id === thread.id ? pinHeading : undefined} {...threadActions} />)}
      </ol>
    </div>
  </aside>
}

function EmptyFeedback({ title, children }: { title: string; children: string }) {
  return <div className="empty-feedback px-2 pt-[37px] pb-[19px] text-center text-muted">
    <span className="empty-icon mx-auto mb-2.5 grid size-11 place-items-center rounded-panel bg-primary-soft text-primary">
      <MessageCircle size={23} aria-hidden="true" />
    </span>
    <h3 className="text-[15px] tracking-tight text-ink">{title}</h3>
    <p className="mx-auto mt-[5px] max-w-[30ch] text-[12px]">{children}</p>
  </div>
}
