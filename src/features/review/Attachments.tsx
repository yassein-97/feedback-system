import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Download, FileText, Paperclip, X } from 'lucide-react'
import { attachmentLimits, attachmentSize, attachmentType, uploadAttachmentTypes, uploadAttachmentType, hasAttachmentPreview } from '../../../shared/attachments.ts'
import type { Attachment } from '../../../shared/attachments.ts'
import { errorMessage, requestBlob } from '../../shared/api/client.ts'
import { Notice } from '../../shared/ui/index.ts'
import { uploadLimitError } from './attachment-upload.ts'

const fileKey = (file: File) => JSON.stringify([file.name, file.size, file.lastModified])
const accepted = Object.keys(uploadAttachmentTypes).map((extension) => '.' + extension).join(',')

export type StoredAttachments = { files: Attachment[]; apiPath: string; token?: string }
export type AttachmentEdit = { files: File[]; removeIds: string[] }

function DraftImage({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const element = image.current
    if (!element) return
    const link = URL.createObjectURL(file.slice(0, file.size, attachmentType(file.name)))
    element.src = link
    return () => URL.revokeObjectURL(link)
  }, [file])
  return <img ref={image} className="attachment-image block size-[38px] rounded-control bg-surface-raised object-contain" alt={'Preview of ' + file.name} />
}

function AttachmentRow({ name, size, preview, action }: { name: string; size: number; preview?: ReactNode; action: ReactNode }) {
  return <div className="attachment-row grid grid-cols-[38px_minmax(0,1fr)_34px] items-center gap-2 rounded-panel border border-line bg-white p-[5px] text-ink [&>svg]:justify-self-center">
    {preview ?? <FileText size={20} aria-hidden="true" />}
    <div className="attachment-label flex flex-col text-[11px]"><strong className="truncate">{name}</strong><span className="text-muted">{attachmentSize(size)}</span></div>
    {action}
  </div>
}

export function AttachmentPicker({ files, onChange, disabled, stored, onRemove }: {
  files: File[]; onChange: (files: File[]) => void; disabled: boolean
  stored?: StoredAttachments; onRemove: (id: string) => void
}) {
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const pick = useRef<HTMLButtonElement>(null)
  const hintId = useId()
  const total = files.length + (stored?.files.length ?? 0)

  function add(selected: FileList) {
    const next = [...files]
    let warning = ''
    for (const file of Array.from(selected)) {
      if (next.some((item) => fileKey(file) === fileKey(item))) continue
      if (!uploadAttachmentType(file.name) || !file.size || file.name.length > 160) {
        warning = 'Choose a PNG, JPG, GIF, or WebP image with a filename up to 160 characters.'
      } else if (file.size > attachmentLimits.bytes) {
        warning = 'Each attachment must be 5 MB or smaller.'
      } else if (next.length + (stored?.files.length ?? 0) >= attachmentLimits.count) {
        warning = 'You can add up to three attachments per comment.'
      } else {
        const uploadError = uploadLimitError([...next, file])
        if (uploadError) {
          warning = uploadError
          continue
        }
        next.push(file)
      }
    }
    setError(warning)
    onChange(next)
  }

  function removeButton(name: string, remove: () => void) {
    return <button className="icon-button" type="button" aria-label={'Remove ' + name} disabled={disabled}
      onClick={() => { remove(); setError(''); pick.current?.focus() }}>
      <X size={15} aria-hidden="true" />
    </button>
  }

  return <div className="attachment-picker mt-1 grid gap-1.5">
    <div className="attachment-drop flex flex-wrap items-center gap-x-2.5 gap-y-[7px] rounded-panel border border-dashed border-line-strong bg-surface-raised p-[7px] text-[11px] text-muted data-[dragging=true]:border-primary data-[dragging=true]:bg-primary-soft data-[dragging=true]:text-[var(--success)]" data-dragging={dragging}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
        if (!disabled) setDragging(true)
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDragging(false)
        if (!disabled) add(event.dataTransfer.files)
      }}>
      <input className="attachment-file-input hidden" aria-label="Select attachments" ref={input} type="file"
        accept={accepted} multiple hidden disabled={disabled}
        onChange={(event) => {
          if (event.currentTarget.files) add(event.currentTarget.files)
          event.currentTarget.value = ''
        }} />
      <button ref={pick} className="button button-small" type="button" disabled={disabled}
        aria-describedby={hintId} onClick={() => input.current?.click()}>
        <Paperclip size={15} aria-hidden="true" />Attach files
      </button>
      <span id={hintId}>or drop here · {import.meta.env.VITE_RMC_VERCEL ? '3 files, 3.8 MB total' : '3 files, 5 MB each'}</span>
    </div>
    {total > 0 && <ul className="attachment-list mx-0 mt-1.5 mb-px grid list-none gap-[5px] p-0" aria-label="Attachments in this draft">
      {stored?.files.map((attachment) => <li key={attachment.id}>
        <AttachmentRow name={attachment.name} size={attachment.bytes}
          preview={hasAttachmentPreview(attachment.type)
            ? <StoredAttachmentImage attachment={attachment} apiPath={stored.apiPath} token={stored.token} /> : undefined}
          action={removeButton(attachment.name, () => onRemove(attachment.id))} />
      </li>)}
      {files.map((file) => <li key={fileKey(file)}>
        <AttachmentRow name={file.name} size={file.size}
          preview={hasAttachmentPreview(attachmentType(file.name)) ? <DraftImage file={file} /> : undefined}
          action={removeButton(file.name, () => onChange(files.filter((item) => item !== file)))} />
      </li>)}
    </ul>}
    {error && <Notice message={error} />}
  </div>
}

type AttachmentSource = { attachment: Attachment; apiPath: string; token?: string }

function StoredAttachmentImage({ attachment, apiPath, token }: AttachmentSource) {
  const { id, name, type } = attachment
  const path = apiPath + '/attachments/' + id
  const image = useRef<HTMLImageElement>(null)
  const [preview, setPreview] = useState('')

  useEffect(() => {
    const element = image.current
    if (!element) return
    const controller = new AbortController()
    let url = ''
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      // Use the authorized request so guest tokens stay out of image URLs.
      void requestBlob(path, { token, signal: controller.signal }).then((blob) => {
        if (controller.signal.aborted) return
        url = URL.createObjectURL(blob.slice(0, blob.size, type))
        setPreview(url)
      }).catch(() => {})
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [path, token, type])

  return <img ref={image} className="attachment-image block size-[38px] rounded-control bg-surface-raised object-contain" src={preview || undefined} alt={'Preview of ' + name} />
}

function PostedAttachment({ attachment, apiPath, token }: AttachmentSource) {
  const { id, name, type, bytes } = attachment
  const path = apiPath + '/attachments/' + id
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function download() {
    setBusy(true)
    setError('')
    try {
      const blob = await requestBlob(path, { token })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return <li className="posted-attachment [&_.notice]:mt-1">
    <AttachmentRow name={name} size={bytes}
      preview={hasAttachmentPreview(type) ? <StoredAttachmentImage attachment={attachment} apiPath={apiPath} token={token} /> : undefined}
      action={<button type="button" className="icon-button" aria-label={'Download ' + name} disabled={busy} onClick={download}>
        <Download size={16} aria-hidden="true" />
      </button>} />
    {error && <Notice message={error} />}
  </li>
}

export function PostedAttachments({ files, apiPath, token }: StoredAttachments) {
  return files.length > 0 && <ul className="attachment-list mx-0 mt-1.5 mb-px grid list-none gap-[5px] p-0" aria-label="Comment attachments">
    {files.map((attachment) => <PostedAttachment key={attachment.id} attachment={attachment} apiPath={apiPath} token={token} />)}
  </ul>
}
