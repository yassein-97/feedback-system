import { ReviewCheckbox } from './components/ReviewCheckbox.tsx'
import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { BadgeCheck, Check, CornerDownRight } from 'lucide-react'
import { limits } from '../../../shared/review.ts'
import { attachmentLimits } from '../../../shared/attachments.ts'
import { errorMessage } from '../../shared/api/client.ts'
import { Notice } from '../../shared/ui/index.ts'
import { AttachmentPicker } from './Attachments.tsx'
import { uploadLimitError } from './attachment-upload.ts'
import type { AttachmentEdit, StoredAttachments } from './Attachments.tsx'
import type { CommentText } from '../preview/comment-storage.ts'

export type FeedbackAuthor = { name: string; google: boolean; onGoogle?: () => void }

export function MessageForm({ kind, guest, initialBody, attachments, recovered, draftDialog, onDraftChange, onSubmit, onCancel, captureScreenshot }: {
  kind: 'comment' | 'reply'; guest?: FeedbackAuthor
  initialBody?: string
  attachments?: StoredAttachments
  recovered?: CommentText
  draftDialog?: boolean
  onDraftChange?: (content: CommentText) => void
  onSubmit: (body: string, changes: AttachmentEdit, requestsChange: boolean, idempotencyKey: string) => Promise<void>
  onCancel?: () => void
  captureScreenshot?: (signal: AbortSignal) => Promise<File>
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [content, setContent] = useState<CommentText>(() => recovered ?? {
    body: initialBody ?? '', files: [], requestsChange: true, idempotencyKey: crypto.randomUUID(),
  })
  const [removeIds, setRemoveIds] = useState<string[]>([])
  const submitting = useRef(false)
  const captureRequest = useRef<AbortController>(null)
  const message = useRef<HTMLTextAreaElement>(null)
  const id = useId()
  const editing = initialBody !== undefined
  const canAttach = kind === 'comment'
  const drafting = canAttach && !editing
  const { body, files, requestsChange, idempotencyKey } = content
  const text = body.trim()
  const retained = attachments && {
    ...attachments, files: attachments.files.filter(({ id }) => !removeIds.includes(id)),
  }
  const hasFiles = files.length > 0 || Boolean(retained?.files.length)
  const needsText = drafting || !hasFiles
  const label = kind === 'comment' ? 'Comment' : 'Reply'

  useEffect(() => {
    if (!draftDialog && (editing || kind === 'comment')) message.current?.focus()
  }, [draftDialog, editing, kind])
  useEffect(() => () => captureRequest.current?.abort(), [])

  function update(changes: Partial<CommentText>) {
    // Keep the same key for retries, and start a new attempt after an edit.
    const next = { ...content, ...changes, idempotencyKey: crypto.randomUUID() }
    setContent(next)
    onDraftChange?.(next)
  }

  async function takeScreenshot() {
    if (!captureScreenshot || captureRequest.current) return
    const controller = new AbortController()
    captureRequest.current = controller
    setCapturing(true)
    setError('')
    try {
      const image = await captureScreenshot(controller.signal)
      if (!controller.signal.aborted) {
        const nextFiles = [...files, image]
        const uploadError = uploadLimitError(nextFiles)
        if (uploadError) setError(uploadError)
        else update({ files: nextFiles })
      }
    } catch {
      // Keep the draft open so the reviewer can retry or attach an image.
    } finally {
      captureRequest.current = null
      if (!controller.signal.aborted) setCapturing(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current || captureRequest.current) return
    if (!text && needsText) {
      setError(drafting ? 'Write a comment before saving.' : canAttach ? 'Write a comment or attach a file.' : 'Enter a message.')
      return
    }
    const uploadError = uploadLimitError(files)
    if (uploadError) {
      setError(uploadError)
      return
    }
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      await onSubmit(text, { files, removeIds }, requestsChange, idempotencyKey)
      setContent({ ...content, body: '', files: [], idempotencyKey: crypto.randomUUID() })
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  const options = <>
    {canAttach && <AttachmentPicker files={files} onChange={(next) => update({ files: next })} disabled={busy || capturing} stored={retained}
      onRemove={(id) => setRemoveIds((current) => [...current, id])} />}
    {captureScreenshot && files.length < attachmentLimits.count && <button type="button" className="button button-small"
      disabled={busy || capturing} onClick={takeScreenshot}>Capture preview screenshot</button>}
    {drafting && guest && <ReviewCheckbox checked={requestsChange} disabled={busy || capturing}
      onChange={(event) => update({ requestsChange: event.currentTarget.checked })}>
      Request a change
    </ReviewCheckbox>}
    {error && <Notice message={error} />}
  </>

  return <form className={`message-form message-form-${kind} grid gap-[5px]`} onSubmit={submit} aria-label={'Write a ' + kind}
    onKeyDown={(event) => {
      if (event.key === 'Escape' && onCancel && !busy) {
        event.preventDefault()
        onCancel()
      }
    }}>
    {!drafting && guest && (guest.name || guest.onGoogle) && <div className="composer-identity flex flex-wrap items-center gap-x-[9px] gap-y-[5px] text-[11px] text-muted empty:hidden">
      {guest.name && <span>{guest.google && <BadgeCheck size={14} aria-hidden="true" />}
        Posting as <strong>{guest.name}</strong></span>}
      {guest.onGoogle && <button type="button" className="thread-select" onClick={guest.onGoogle} disabled={busy || capturing}>
        {guest.google ? 'Manage identity' : 'Use Google name'}
      </button>}
    </div>}
    <label className="message-label" htmlFor={id}>{editing ? 'Edit ' + kind : label}</label>
    <textarea id={id} ref={message} name="body" value={body} onChange={(event) => update({ body: event.target.value })}
      placeholder={kind === 'comment' ? 'What should change here?' : 'Write a reply…'}
      rows={kind === 'comment' ? 4 : 3} maxLength={limits.message} required={needsText} disabled={busy || capturing} />
    {draftDialog ? <div className="draft-options">{options}</div> : options}
    <div className="message-actions mt-[3px] flex flex-wrap justify-end gap-[5px]">
      {onCancel && <button className="button button-small" type="button" onClick={onCancel} disabled={busy}>Cancel</button>}
      <button className="button button-primary button-small" type="submit" disabled={busy || capturing || (!text && needsText)}>
        {canAttach ? <Check size={15} aria-hidden="true" /> : <CornerDownRight size={15} aria-hidden="true" />}
        {editing ? (busy ? 'Saving…' : 'Save changes')
          : drafting ? (busy ? 'Saving…' : 'Save') : (busy ? 'Posting…' : 'Post reply')}
      </button>
    </div>
  </form>
}
