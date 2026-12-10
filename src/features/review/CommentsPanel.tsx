import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { BadgeCheck, Check, ChevronDown, ChevronUp, LocateOff, MapPin, MessageCircle, RotateCcw, X } from 'lucide-react'
import type { Message, Status, Thread } from '../../../shared/review.ts'
import { matchesViewport } from '../../../shared/review-context.ts'
import { Avatar, EmptyFeedback, Notice, SearchField } from '../../ui.tsx'
import { errorMessage } from '../../api.ts'
import { MessageForm } from './MessageForm.tsx'
import type { FeedbackAuthor } from './MessageForm.tsx'
import { PostedMessage } from './PostedMessage.tsx'
import { InternalNotes } from './InternalNotes.tsx'
import type { AttachmentEdit } from './Attachments.tsx'

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function MessageByline({ message }: { message: Message }) {
  return <div className="message-byline">
    <Avatar name={message.author} owner={message.owner} />
    <div><span className="message-author">{message.author}</span>
      {message.owner && <span className="owner-label">Owner</span>}
      {message.google && <span className="owner-label google-byline"><BadgeCheck size={12} aria-hidden="true" />Google profile</span>}
      <time dateTime={message.createdAt}>{dateFormat.format(new Date(message.createdAt))}</time>
      {message.editedAt && <span className="edited-label" title={dateFormat.format(new Date(message.editedAt))}>Edited</span>}
    </div>
  </div>
}

function ThreadStatus({ status }: { status: Status }) {
  return <span className={'thread-status thread-status-' + status}>
    {status === 'resolved' ? <Check size={12} aria-hidden="true" /> : <i aria-hidden="true" />}
    {status === 'resolved' ? 'Resolved' : 'Open'}
  </span>
}

type FeedbackActions = {
  onEdit: (commentId: string, replyId: string | null, body: string, changes?: AttachmentEdit) => Promise<void>
  onDelete: (commentId: string, replyId: string | null) => Promise<void>
}

export type FeedbackFilters = { status: 'all' | Status; query: string }

function ThreadActions({ thread, canResolve, canReply, guest, onReply, onStatus, onEdit, onDelete }: {
  thread: Thread; canResolve: boolean; canReply: boolean; guest?: FeedbackAuthor
  onReply: (id: string, body: string, key: string) => Promise<void>
  onStatus: (id: string, status: Status) => Promise<void>
} & FeedbackActions) {
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  async function toggleStatus() {
    setFailure('')
    setBusy(true)
    try {
      await onStatus(thread.id, thread.status === 'open' ? 'resolved' : 'open')
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return <div className="thread-detail">
    {thread.replies.length > 0 && <ol className="replies" aria-label="Replies">
      {thread.replies.map((reply) => <li key={reply.id}>
        <MessageByline message={reply} />
        <PostedMessage message={reply} kind="reply" onEdit={(body) => onEdit(thread.id, reply.id, body)}
          onDelete={() => onDelete(thread.id, reply.id)} />
      </li>)}
    </ol>}
    {canReply && <MessageForm kind="reply" guest={guest} onSubmit={(body, _changes, _request, key) => onReply(thread.id, body, key)} />}
    {canResolve && <div className="owner-thread-actions">
      {failure && <Notice message={failure} />}
      <button className="button button-small" onClick={() => void toggleStatus()} disabled={busy}>
        {thread.status === 'open' ? <Check size={15} aria-hidden="true" /> : <RotateCcw size={15} aria-hidden="true" />}
        {thread.status === 'open' ? 'Resolve comment' : 'Reopen comment'}
      </button>
    </div>}
  </div>
}

export function CommentsPanel({
  reviewDetails,
  open, onClose, filters, onFiltersChange, threads, available, viewport, selectedId, pinSelected, canManage, canComment, guest, apiPath, token,
  onToggleThread, onView, onReply, onStatus, onEdit, onDelete, onCommentMode, onReattach, onCorrect, onVersionLink, correctionLink, notes, generalCommentRef,
}: {
  open: boolean; onClose: () => void
  reviewDetails?: ReactNode
  generalCommentRef?: Ref<HTMLDivElement>
  filters: FeedbackFilters; onFiltersChange: (filters: FeedbackFilters) => void
  threads: Thread[]; available: Set<string>; selectedId?: string; pinSelected?: { id: string }
  viewport?: { width: number; height: number }
  canManage: boolean; canComment: boolean; guest?: FeedbackAuthor; apiPath: string; token?: string
  notes?: { pageId: string; versionId: string }
  onToggleThread: (id: string) => void
  onView?: (thread: Thread) => void
  onReply: (id: string, body: string, key: string) => Promise<void>
  onStatus: (id: string, status: Status) => Promise<void>; onCommentMode: () => void
  onReattach: (thread: Thread) => void; onCorrect: (thread: Thread) => void; onVersionLink: (versionId: string) => string
  correctionLink?: (commentId: string) => string
} & FeedbackActions) {
  const pinHeading = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const term = filters.query.trim().toLowerCase()
  const shown = threads.filter((thread) => {
    if (filters.status !== 'all' && thread.status !== filters.status) return false
    return !term || [thread, ...thread.replies].some((item) =>
      item.body.toLowerCase().includes(term) || item.author.toLowerCase().includes(term))
  })
  const counts = {
    all: threads.length,
    open: threads.filter((thread) => thread.status === 'open').length,
    resolved: threads.filter((thread) => thread.status === 'resolved').length,
  }

  useEffect(() => {
    if (!open) return
    const target = pinHeading.current ?? closeButton.current
    target?.scrollIntoView({ block: 'nearest' })
    target?.focus({ preventScroll: true })
  }, [open, pinSelected])

  return <aside id="feedback-panel" className="comments-panel" aria-labelledby="comments-heading" hidden={!open}
    onKeyDown={(event) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.currentTarget.querySelector('dialog[open]')) {
        event.preventDefault()
        onClose()
      }
    }}>
    <header className="comments-header">
      <div className="comments-title"><MessageCircle size={19} aria-hidden="true" />
        <h2 id="comments-heading">Feedback</h2><span>{threads.length}</span></div>
      <div className="comments-header-actions">
        {canComment && <button className="button button-small" onClick={onCommentMode}>
          <MapPin size={15} aria-hidden="true" />Add comment
        </button>}
        {generalCommentRef && <div className="comments-general-comment" ref={generalCommentRef} />}
        <button ref={closeButton} className="icon-button" aria-label="Close feedback" title="Close feedback" onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
    </header>
    {threads.length > 0 && <div className="feedback-search">
      <SearchField label="Search feedback" value={filters.query}
        onChange={(query) => onFiltersChange({ ...filters, query })} />
    </div>}
    <div className="filters" role="group" aria-label="Filter feedback">
      {(['all', 'open', 'resolved'] as const).map((value) => (
        <button key={value} aria-pressed={value === filters.status}
          onClick={() => onFiltersChange({ ...filters, status: value })}>
          {value[0].toUpperCase() + value.slice(1)} <span>{counts[value]}</span>
        </button>
      ))}
    </div>
    <div className="comments-content">
      {reviewDetails}
      {!shown.length && <>
        <EmptyFeedback title={threads.length ? 'No matching feedback' : 'No feedback yet'}>
          {threads.length ? 'Try a different search or status filter.'
            : canComment ? 'Click a page element in Comment mode to start a thread.' : 'Feedback for this review will appear here.'}
        </EmptyFeedback>
        {threads.length > 0 && <div className="feedback-reset"><button className="button button-small"
          onClick={() => onFiltersChange({ status: 'all', query: '' })}>Reset filters</button></div>}
      </>}
      <ol className="threads">
        {shown.map((thread) => {
          const selected = selectedId === thread.id
          const disclosureLabel = selected ? 'Hide thread' : 'View thread'
          const DisclosureIcon = selected ? ChevronUp : ChevronDown
          const pinContext = thread.anchorContext ?? thread.context
          const otherViewport = pinContext && viewport && !matchesViewport(pinContext, viewport)
          return <li className={'thread' + (selected ? ' thread-selected' : '')} key={thread.id}>
            <div className="thread-top">
              <span className="pin-label">{thread.number}</span>
              <MessageByline message={thread} />
              <ThreadStatus status={thread.status} />
            </div>
            {thread.requestsChange && <p className="request-label">Change request{thread.mandatory && ' · Required for approval'}</p>}
            {thread.carried && thread.originVersionId && <a className="thread-select" href={onVersionLink(thread.originVersionId)}>
              View original version
            </a>}
            {thread.correctionFor && <p className="anchor-state">Correction of earlier feedback</p>}
            <PostedMessage message={thread} kind="comment" attachments={{ files: thread.attachments, apiPath, token }}
              onView={thread.anchor && onView ? () => onView(thread) : undefined}
              onEdit={(body, changes) => onEdit(thread.id, null, body, changes)}
              onDelete={() => onDelete(thread.id, null)} />
            {thread.anchor && !available.has(thread.id) && <p className="anchor-state"><LocateOff size={14} aria-hidden="true" />
              {otherViewport ? 'Pin is from another viewport' : 'Referenced element missing or hidden'}</p>}
            {!thread.anchor && <p className="anchor-state">General comment</p>}
            <button type="button" className="thread-select" aria-expanded={selected}
              aria-label={`${disclosureLabel} for comment ${thread.number}`}
              ref={pinSelected?.id === thread.id ? pinHeading : undefined} onClick={() => onToggleThread(thread.id)}>
              <DisclosureIcon size={15} aria-hidden="true" />{disclosureLabel}
              {!selected && thread.replies.length > 0 && <span>· {thread.replies.length} {thread.replies.length === 1 ? 'reply' : 'replies'}</span>}
            </button>
            {selected && <>
              {canManage && thread.anchor && (thread.carried || (!otherViewport && !available.has(thread.id))) && <button type="button" className="thread-select" onClick={() => onReattach(thread)}>
                <MapPin size={15} aria-hidden="true" /> Reattach pin
              </button>}
              {canComment && thread.canCorrect && <button type="button" className="thread-select" onClick={() => onCorrect(thread)}>
                Submit a correction
              </button>}
              {correctionLink && thread.canCorrect && <a className="thread-select" href={correctionLink(thread.id)}>
                Submit a correction in the current review
              </a>}
              <ThreadActions thread={thread} canResolve={canManage} canReply={canComment && !thread.carried} guest={guest}
                onReply={onReply} onStatus={onStatus} onEdit={onEdit} onDelete={onDelete} />
              {notes && <InternalNotes key={notes.versionId} {...notes} commentId={thread.id} canWrite={canManage} />}
            </>}
          </li>
        })}
      </ol>
    </div>
  </aside>
}
