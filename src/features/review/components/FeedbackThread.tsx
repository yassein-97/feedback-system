import { useState, type Ref } from 'react'
import { BadgeCheck, Check, ChevronDown, ChevronUp, LocateOff, MapPin, RotateCcw } from 'lucide-react'
import type { Message, Status, Thread } from '../../../../shared/review.ts'
import { matchesViewport } from '../../../../shared/review-context.ts'
import { Avatar, Notice } from '../../../shared/ui/index.ts'
import { errorMessage } from '../../../shared/api/client.ts'
import { MessageForm, type FeedbackAuthor } from '../MessageForm.tsx'
import { PostedMessage } from '../PostedMessage.tsx'
import { InternalNotes } from '../InternalNotes.tsx'
import type { AttachmentEdit } from '../Attachments.tsx'

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function MessageByline({ message }: { message: Message }) {
  return <div className="message-byline flex min-w-0 items-start gap-1.5">
    <Avatar name={message.author} owner={message.owner} />
    <div><span className="message-author text-[12px] font-semibold text-ink [overflow-wrap:anywhere]">{message.author}</span>
      {message.owner && <span className="owner-label ml-[5px] text-[10px] font-[650] text-[var(--success)]">Owner</span>}
      {message.google && <span className="owner-label google-byline ml-[5px] inline-flex items-center gap-1 text-[10px] font-[650] text-[var(--success)]"><BadgeCheck size={12} aria-hidden="true" />Google profile</span>}
      <time className="block text-[10px] leading-[1.25] text-muted" dateTime={message.createdAt}>{dateFormat.format(new Date(message.createdAt))}</time>
      {message.editedAt && <span className="edited-label text-[10px] text-muted" title={dateFormat.format(new Date(message.editedAt))}>Edited</span>}
    </div>
  </div>
}

function ThreadStatus({ status }: { status: Status }) {
  return <span className={`thread-status thread-status-${status} ml-auto inline-flex items-center gap-1 rounded-control px-[5px] py-0.5 text-[10px] font-semibold whitespace-nowrap ${status === 'resolved' ? 'bg-primary-soft text-[var(--success)]' : 'bg-[#fffbeb] text-[#92400e]'}`}>
    {status === 'resolved' ? <Check size={12} aria-hidden="true" /> : <i aria-hidden="true" className="size-[5px] rounded-full bg-current" />}
    {status === 'resolved' ? 'Resolved' : 'Open'}
  </span>
}

type FeedbackActions = {
  onEdit: (commentId: string, replyId: string | null, body: string, changes?: AttachmentEdit) => Promise<void>
  onDelete: (commentId: string, replyId: string | null) => Promise<void>
}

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

  return <div className="thread-detail mt-[7px] border-t border-line pt-[9px]">
    {thread.replies.length > 0 && <ol className="replies my-0 mr-0 ml-0.5 list-none border-l-2 border-line-strong pr-0 pl-2" aria-label="Replies">
      {thread.replies.map((reply) => <li key={reply.id} className="pb-[11px]">
        <MessageByline message={reply} />
        <PostedMessage message={reply} kind="reply" onEdit={(body) => onEdit(thread.id, reply.id, body)}
          onDelete={() => onDelete(thread.id, reply.id)} />
      </li>)}
    </ol>}
    {canReply && <MessageForm kind="reply" guest={guest} onSubmit={(body, _changes, _request, key) => onReply(thread.id, body, key)} />}
    {canResolve && <div className="owner-thread-actions mt-2.5 flex flex-wrap justify-end gap-[5px]">
      {failure && <Notice message={failure} />}
      <button className="button button-small" onClick={() => void toggleStatus()} disabled={busy}>
        {thread.status === 'open' ? <Check size={15} aria-hidden="true" /> : <RotateCcw size={15} aria-hidden="true" />}
        {thread.status === 'open' ? 'Resolve comment' : 'Reopen comment'}
      </button>
    </div>}
  </div>
}

export type FeedbackThreadActions = {
  onToggleThread: (id: string) => void
  onView?: (thread: Thread) => void
  onReply: (id: string, body: string, key: string) => Promise<void>
  onStatus: (id: string, status: Status) => Promise<void>
  onReattach: (thread: Thread) => void
  onCorrect: (thread: Thread) => void
  onVersionLink: (versionId: string) => string
  correctionLink?: (commentId: string) => string
} & FeedbackActions

export function FeedbackThread({
  thread, selected, anchorAvailable, viewport, canManage, canComment, guest, apiPath, token, notes, disclosureRef,
  onToggleThread, onView, onReply, onStatus, onEdit, onDelete, onReattach, onCorrect, onVersionLink, correctionLink,
}: {
  thread: Thread
  selected: boolean
  anchorAvailable: boolean
  viewport?: { width: number; height: number }
  canManage: boolean
  canComment: boolean
  guest?: FeedbackAuthor
  apiPath: string
  token?: string
  notes?: { pageId: string; versionId: string }
  disclosureRef?: Ref<HTMLButtonElement>
} & FeedbackThreadActions) {
  const disclosureLabel = selected ? 'Hide thread' : 'View thread'
  const DisclosureIcon = selected ? ChevronUp : ChevronDown
  const pinContext = thread.anchorContext ?? thread.context
  const otherViewport = pinContext && viewport && !matchesViewport(pinContext, viewport)
  return <li className={'thread rounded-panel border bg-white p-3 shadow-card ' + (selected ? 'thread-selected border-primary' : 'border-line')}>
    <div className="thread-top flex items-start gap-[7px]">
      <span className="pin-label mt-0.5">{thread.number}</span>
      <MessageByline message={thread} />
      <ThreadStatus status={thread.status} />
    </div>
    {thread.requestsChange && <p className="request-label mt-[7px] text-[11px] font-semibold text-[#92400e]">Change request{thread.mandatory && ' · Required for approval'}</p>}
    {thread.carried && thread.originVersionId && <a className="thread-select" href={onVersionLink(thread.originVersionId)}>
      View original version
    </a>}
    {thread.correctionFor && <p className="anchor-state my-[7px] flex items-center gap-[5px] text-[11px] text-muted">Correction of earlier feedback</p>}
    <PostedMessage message={thread} kind="comment" attachments={{ files: thread.attachments, apiPath, token }}
      onView={thread.anchor && onView ? () => onView(thread) : undefined}
      onEdit={(body, changes) => onEdit(thread.id, null, body, changes)}
      onDelete={() => onDelete(thread.id, null)} />
    {thread.anchor && !anchorAvailable && <p className="anchor-state my-[7px] flex items-center gap-[5px] text-[11px] text-muted"><LocateOff size={14} aria-hidden="true" />
      {otherViewport ? 'Pin is from another viewport' : 'Referenced element missing or hidden'}</p>}
    {!thread.anchor && <p className="anchor-state my-[7px] flex items-center gap-[5px] text-[11px] text-muted">General comment</p>}
    <button type="button" className="thread-select" aria-expanded={selected}
      aria-label={`${disclosureLabel} for comment ${thread.number}`}
      ref={disclosureRef} onClick={() => onToggleThread(thread.id)}>
      <DisclosureIcon size={15} aria-hidden="true" />{disclosureLabel}
      {!selected && thread.replies.length > 0 && <span>· {thread.replies.length} {thread.replies.length === 1 ? 'reply' : 'replies'}</span>}
    </button>
    {selected && <>
      {canManage && thread.anchor && (thread.carried || (!otherViewport && !anchorAvailable)) && <button type="button" className="thread-select" onClick={() => onReattach(thread)}>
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
}
