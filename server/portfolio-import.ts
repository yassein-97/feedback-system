import { randomUUID } from 'node:crypto'
import { isImportOrigin } from './config.ts'
import type { ImportedPreview } from './database.ts'
import { ApiError } from './http.ts'
import { fetchPreviewPage, prepareSnapshot } from './preview-import.ts'
import { publicHttpsUrl } from './public-preview-fetch.ts'
import type { ProjectType } from '../shared/portfolio.ts'

export function projectType(value: unknown): ProjectType {
  if (value === 'single' || value === 'multiple' || value === 'website') return value
  throw new ApiError(400, 'Choose a project type.')
}

export function projectUrls(type: ProjectType, value: unknown) {
  if (!Array.isArray(value) || (type === 'single' ? value.length !== 1 : value.length < 2)) {
    throw new ApiError(400, type === 'single' ? 'Enter one landing page URL.' : 'Enter at least two page URLs.')
  }
  const seen = new Map<string, number>()
  return value.map((entry, index) => {
    const url = typeof entry === 'string' && entry.length <= 2048 ? publicHttpsUrl(entry.trim()) : undefined
    if (!url) throw new ApiError(400, `Enter a public HTTPS address for page URL ${index + 1}.`)
    if (!isImportOrigin(url.origin)) throw new ApiError(400, `The domain for page URL ${index + 1} is outside the workspace’s allowed origins.`)
    url.hash = ''
    const previous = seen.get(url.href)
    if (previous !== undefined) throw new ApiError(400, `Page URL ${index + 1} duplicates page URL ${previous + 1}.`)
    seen.set(url.href, index)
    return url.href
  })
}

export async function prepareImportedPage(url: string, signal?: AbortSignal): Promise<ImportedPreview> {
  const source = await fetchPreviewPage(url, signal)
  const id = 'import-' + randomUUID()
  const snapshot = prepareSnapshot(source, '/previews/' + id + '/')
  return { id, url: source.url.href, ...snapshot, sourceHtml: source.html, thumbnail: null }
}

export async function prepareProjectPages(urls: string[], signal: AbortSignal) {
  const pages: ImportedPreview[] = []
  const destinations = new Map<string, number>()
  const snapshotBudget = 48 * 1024 * 1024
  let retainedBytes = 0
  for (let offset = 0; offset < urls.length; offset += 4) {
    const batch = await Promise.all(urls.slice(offset, offset + 4).map(async (url, index) => {
      try { return await prepareImportedPage(url, signal) }
      catch (error) {
        if (!(error instanceof ApiError)) throw error
        throw new ApiError(error.status, `Page URL ${offset + index + 1} could not be imported. ${error.message}`)
      }
    }))
    for (const [index, page] of batch.entries()) {
      const position = offset + index
      const previous = destinations.get(page.url)
      if (previous !== undefined) throw new ApiError(409, `Page URL ${position + 1} opens the same page as URL ${previous + 1}.`)
      destinations.set(page.url, position)
      retainedBytes += Buffer.byteLength(page.sourceHtml) + Buffer.byteLength(page.html)
      if (retainedBytes > snapshotBudget) throw new ApiError(413, 'These pages exceed the combined import size. Create the project with fewer pages and add the rest afterward.')
      pages.push(page)
    }
  }
  return pages
}
