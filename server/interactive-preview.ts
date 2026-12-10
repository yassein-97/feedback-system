import { isImportOrigin } from './config.ts'
import { db, findPreviewSource, findSnapshotWithSource } from './database.ts'
import { ApiError } from './http.ts'
import { publishedAssetRetryAge } from './preview-assets.ts'
import { fetchPreviewPage, hasSnapshotForm, prepareInteractive, renderSnapshot } from './preview-import.ts'

type Snapshot = Awaited<ReturnType<typeof loadSnapshotPreview>>

function preparedDocuments<T>(markup: (document: T) => string) {
  const pending = new Map<string, Promise<T>>()
  const prepared = new Map<string, { document: T; expires: number; bytes: number }>()
  const byteLimit = 4 * 1024 * 1024
  let used = 0

  function evict(key: string) {
    const entry = prepared.get(key)
    if (!entry) return
    used -= entry.bytes
    prepared.delete(key)
  }

  return (key: string, load: () => Promise<T>) => {
    const cached = prepared.get(key)
    if (cached && cached.expires > Date.now()) return Promise.resolve(cached.document)
    if (cached) evict(key)
    const existing = pending.get(key)
    if (existing) return existing
    const loading = load().then((document) => {
      const bytes = markup(document).length * 2
      if (bytes > 0 && bytes <= byteLimit) {
        while (used + bytes > byteLimit || prepared.size >= 64) evict(prepared.keys().next().value!)
        // Refresh prepared documents when failed font and SVG requests can be retried.
        prepared.set(key, { document, bytes, expires: Date.now() + publishedAssetRetryAge })
        used += bytes
      }
      return document
    }).finally(() => pending.delete(key))
    pending.set(key, loading)
    return loading
  }
}

const preparedInteractive = preparedDocuments<string>((markup) => markup)
const preparedSnapshot = preparedDocuments<Snapshot>((snapshot) => snapshot?.hasSource ? snapshot.markup : '')
const formPreviews = new Map<string, boolean>()

export async function hasFormPreview(id: string) {
  const known = formPreviews.get(id)
  if (known !== undefined) return known
  const saved = await findPreviewSource(id)
  if (!saved?.source_html) return false
  const url = new URL(saved.source_url)
  const available = isImportOrigin(url.origin) && hasSnapshotForm(saved.source_html, url)
  // Imported markup is immutable once populated. Avoid reading and parsing it on every review poll.
  if (formPreviews.size >= 128) formPreviews.delete(formPreviews.keys().next().value!)
  formPreviews.set(id, available)
  return available
}

async function loadInteractivePreview(id: string, forms: boolean) {
  const saved = await findPreviewSource(id)
  if (!saved) throw new ApiError(404, 'Preview page not found.')
  const url = new URL(saved.source_url)
  if (!isImportOrigin(url.origin)) throw new ApiError(403, 'This landing page origin is no longer approved.')
  if (saved.source_html !== null) return prepareInteractive({ url, html: saved.source_html }, id, forms)

  const source = await fetchPreviewPage(url.href)
  const stored = await db.prepare('UPDATE previews SET source_url = ?, source_html = ? WHERE id = ?')
    .run(source.url.href, source.html, id)
  if (!stored.changes) throw new ApiError(404, 'Preview page not found.')
  return prepareInteractive(source, id, forms)
}

export function interactivePreview(id: string, forms = false) {
  const key = forms ? id + ':forms' : id
  return preparedInteractive(key, () => loadInteractivePreview(id, forms))
}

async function loadSnapshotPreview(id: string) {
  const saved = await findSnapshotWithSource(id)
  if (!saved) return
  const url = new URL(saved.source_url)
  const rendered = isImportOrigin(url.origin)
    ? await renderSnapshot(saved.snapshot_html, url, id, saved.source_html ?? undefined)
    : { markup: saved.snapshot_html, formOrigins: [] }
  // Opening an older import in interactive mode can populate its original markup.
  return { ...rendered, sourceOrigin: url.origin, hasSource: saved.source_html !== null }
}

// The routes authorize each request before looking up a prepared document.
export function snapshotPreview(id: string) {
  return preparedSnapshot(id, () => loadSnapshotPreview(id))
}
