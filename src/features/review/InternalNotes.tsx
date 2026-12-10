import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { limits } from '../../../shared/review.ts'
import { errorMessage, request } from '../../shared/api/client.ts'
import { Notice } from '../../shared/ui/index.ts'

type Note = { id: string; author: string; body: string; createdAt: string }

export function InternalNotes({ pageId, versionId, commentId, canWrite }: {
  pageId: string; versionId: string; commentId: string; canWrite: boolean
}) {
  const path = `/projects/${pageId}/versions/${versionId}/comments/${commentId}/notes`
  const [notes, setNotes] = useState<Note[]>()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const attempt = useRef<{ body: string; key: string }>(null)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    request<{ notes: Note[] }>(path, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) { setError(''); setNotes(result.notes) }
    }).catch((error) => { if (!controller.signal.aborted) setError(errorMessage(error)) })
    return () => controller.abort()
  }, [open, path])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = text.trim()
    if (!body || busy) return
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const data = await request<{ notes: Note[] }>(path, { method: 'POST', body: { body, idempotencyKey: attempt.current.key } })
      setNotes(data.notes)
      attempt.current = null
      setText('')
      setNotice('Private note saved.')
    } catch (error) { setError(errorMessage(error)) } finally { setBusy(false) }
  }

  return <details className="internal-notes mt-3 text-[0.875rem]" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer">Private staff notes</summary>
    {open && <>
      {!notes && !error && <p role="status">Loading private notes…</p>}
      {notes?.length === 0 && <p>No private notes yet.</p>}
      {notes && notes.length > 0 && <ul className="my-2 pl-[18px]">{notes.map(({ id, body, author, createdAt }) => <li key={id}>
        <strong>{author}</strong> <time dateTime={createdAt}>{new Date(createdAt).toLocaleString()}</time><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{body}</p>
      </li>)}</ul>}
      {canWrite && notes && <form className="message-form grid gap-[5px]" onSubmit={submit}>
        <label>Private note<textarea className="block w-full" maxLength={limits.message} rows={3} value={text} onChange={(event) => setText(event.target.value)} disabled={busy} required /></label>
        <button className="button button-small" type="submit" disabled={busy || !text.trim()}>{busy ? 'Saving…' : 'Save private note'}</button>
      </form>}
      {error && <Notice message={error} />}{notice && <p role="status">{notice}</p>}
    </>}
  </details>
}
