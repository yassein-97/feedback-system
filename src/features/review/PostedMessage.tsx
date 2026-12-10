import { useState } from 'react'
import { Eye, PencilLine, Trash2 } from 'lucide-react'
import type { Message } from '../../../shared/review.ts'
import { DeleteDialog } from '../../shared/ui/Dialog.tsx'
import { MessageForm } from './MessageForm.tsx'
import { PostedAttachments } from './Attachments.tsx'
import type { AttachmentEdit, StoredAttachments } from './Attachments.tsx'

export function PostedMessage({ message, kind, attachments, onView, onEdit, onDelete }: {
  message: Message; kind: 'comment' | 'reply'
  attachments?: StoredAttachments
  onView?: () => void
  onEdit: (body: string, changes: AttachmentEdit) => Promise<void>; onDelete: () => Promise<void>
}) {
  const [action, setAction] = useState<'edit' | 'delete' | null>(null)
  if (action === 'edit' && message.canEdit) {
    return <div className="edit-message mt-[9px]">
      <MessageForm kind={kind} initialBody={message.body} attachments={attachments} onCancel={() => setAction(null)}
        onSubmit={async (body, changes) => { await onEdit(body, changes); setAction(null) }} />
    </div>
  }

  return <>
    {message.body && <p className={`message-body ${kind === 'reply' ? 'mt-1.5' : 'mt-2'} text-[13px] whitespace-pre-wrap [overflow-wrap:anywhere]`}>{message.body}</p>}
    {attachments && <PostedAttachments {...attachments} />}
    {(onView || message.canEdit || message.canDelete) && <div className="message-controls flex gap-2">
      {onView && <button type="button" className="thread-select" onClick={onView}>
        <Eye size={14} aria-hidden="true" />View
      </button>}
      {message.canEdit && <button className="thread-select" aria-label={'Edit ' + kind} onClick={() => setAction('edit')}>
        <PencilLine size={14} aria-hidden="true" />Edit
      </button>}
      {message.canDelete && <button className="thread-select message-delete" aria-label={'Delete ' + kind} onClick={() => setAction('delete')}>
        <Trash2 size={14} aria-hidden="true" />Delete
      </button>}
    </div>}
    {action === 'delete' && message.canDelete && <DeleteDialog
      title={kind === 'comment' ? 'Delete comment?' : 'Delete reply?'}
      description={kind === 'comment' ? 'The comment, its pin, and its replies will be hidden from the review.'
        : 'This reply will be hidden from the thread.'}
      action={'Delete ' + kind} onClose={() => setAction(null)} onDelete={onDelete} />}
  </>
}
