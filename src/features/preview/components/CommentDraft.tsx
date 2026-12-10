import { useId, useRef } from 'react'
import { LocateOff } from 'lucide-react'
import type { Anchor, ReviewContext } from '../../../../shared/review.ts'
import { MessageForm } from '../../review/MessageForm.tsx'
import type { FeedbackAuthor } from '../../review/MessageForm.tsx'
import type { AttachmentEdit } from '../../review/Attachments.tsx'
import type { DraftSelection } from '../overlay.ts'
import type { CommentText } from '../comment-storage.ts'
import { useDraftDialog } from '../hooks/useDraftDialog.ts'
import './draft-dialog.css'

export type SaveComment = (
  anchor: Anchor, body: string, changes: AttachmentEdit, requestsChange: boolean,
  context: ReviewContext | undefined, idempotencyKey: string,
) => Promise<void>

function isOutside(dialog: HTMLDialogElement, x: number, y: number) {
  const { left, right, top, bottom } = dialog.getBoundingClientRect()
  return x < left || x >= right || y < top || y >= bottom
}

export function CommentDraft({ draft, placement, frameBounds, guest, recovered, persistenceError, captureScreenshot, onDraftChange, onSave, onClose }: {
  draft: DraftSelection; guest?: FeedbackAuthor; recovered?: CommentText; persistenceError: boolean
  placement?: Pick<DraftSelection, 'point' | 'targetBounds'>
  frameBounds: () => DOMRect | undefined
  captureScreenshot?: (signal: AbortSignal) => Promise<File>
  onDraftChange: (content: CommentText) => void; onSave: SaveComment; onClose: () => void
}) {
  const popup = useDraftDialog(placement ?? draft, frameBounds)
  const pressedOutside = useRef(false)
  const saving = useRef(false)
  const titleId = useId()

  function dismiss() {
    if (!saving.current) onClose()
  }

  return <dialog ref={popup} className="comment-draft fixed inset-auto m-0 overflow-auto overscroll-contain" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); dismiss() }}
    onPointerDown={(event) => {
      pressedOutside.current = event.target === event.currentTarget
        && isOutside(event.currentTarget, event.clientX, event.clientY)
    }}
    onClick={(event) => {
      if (pressedOutside.current && event.target === event.currentTarget
        && isOutside(event.currentTarget, event.clientX, event.clientY)) dismiss()
      pressedOutside.current = false
    }}>
    <h2 id={titleId} className="text-[14px] font-[650] text-ink">New comment</h2>
    {!draft.anchor && <p className="anchor-state"><LocateOff size={14} aria-hidden="true" />General comment</p>}
    {persistenceError && <p role="status" className="anchor-state">Draft recovery is unavailable in this browser.</p>}
    <MessageForm kind="comment" draftDialog guest={guest} onCancel={dismiss} recovered={recovered} onDraftChange={onDraftChange}
      captureScreenshot={captureScreenshot}
      onSubmit={async (body, changes, requestsChange, idempotencyKey) => {
        saving.current = true
        try {
          await onSave(draft.anchor, body, changes, requestsChange, draft.context, idempotencyKey)
          onClose()
        } finally {
          saving.current = false
        }
      }} />
  </dialog>
}
