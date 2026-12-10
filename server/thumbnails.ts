import { existsSync } from 'node:fs'
import { waitUntil } from '@vercel/functions'
import { chromium, errors } from 'playwright-core'
import type { Page, Route } from 'playwright-core'
import { importOrigins, isImportOrigin, vercel } from './config.ts'
import { db, findProjectThumbnail, findSnapshot } from './database.ts'
import { fetchPublicPreview, publicHttpsUrl } from './public-preview-fetch.ts'
import { versionFile } from './version-artifacts.ts'

const assetTypes = new Set(['stylesheet', 'image', 'font'])
const assetOrigins = new Set([
  ...importOrigins ?? [], 'https://fonts.googleapis.com', 'https://fonts.gstatic.com', 'https://cdnjs.cloudflare.com',
  ...(process.env.THUMBNAIL_ASSET_ORIGINS ?? '').split(',').map((origin) => origin.trim()).filter(Boolean),
])

async function loadAsset(route: Route, sourceOrigin: string) {
  const request = route.request()
  const url = publicHttpsUrl(request.url())
  if (request.method() !== 'GET' || !assetTypes.has(request.resourceType()) || !url
    || (url.origin !== sourceOrigin && !assetOrigins.has(url.origin))) {
    await route.abort()
    return
  }

  try {
    const response = await fetchPublicPreview(url, { signal: AbortSignal.timeout(4500) })
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      await route.abort()
      return
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > 6 * 1024 * 1024) {
          await reader.cancel()
          await route.abort()
          return
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    await route.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': response.headers.get('content-type') || 'application/octet-stream' },
      body: Buffer.concat(chunks),
    })
  } catch {
    await route.abort().catch(() => {})
  }
}

let serverlessLaunchOptions: Promise<{ executablePath: string; args: string[] }> | undefined

function thumbnailBrowser() {
  if (vercel && !process.env.THUMBNAIL_BROWSER_EXECUTABLE) {
    return serverlessLaunchOptions ??= import('@sparticuz/chromium').then(async ({ default: chromium }) => ({
      executablePath: await chromium.executablePath(), args: chromium.args,
    })).catch((error: unknown) => {
      serverlessLaunchOptions = undefined
      throw error
    })
  }
  const executablePath = process.env.THUMBNAIL_BROWSER_EXECUTABLE
  const channel = !executablePath && !existsSync(chromium.executablePath()) ? 'chrome' : undefined
  return { executablePath, channel, args: [] }
}

async function renderThumbnail(load: (page: Page) => Promise<void>, versioned = false) {
  const { args, ...options } = await thumbnailBrowser()
  const browser = await chromium.launch({
    ...options, timeout: 8000,
    args: versioned ? [...args, '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'] : args,
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 1152, height: 768 }, deviceScaleFactor: 0.5,
      javaScriptEnabled: versioned, serviceWorkers: 'block', offline: versioned,
    })
    await load(page)
    return await page.screenshot({ type: 'jpeg', quality: 76, timeout: 4000 })
  } finally {
    await browser.close()
  }
}

function capture(html: string, sourceOrigin: string) {
  return renderThumbnail(async (page) => {
    let assetCount = 0
    await page.route('**/*', (route) => {
      assetCount += 1
      return assetCount <= 60 ? loadAsset(route, sourceOrigin) : route.abort().catch(() => {})
    })
    try {
      await page.setContent(html, { waitUntil: 'load', timeout: 7000 })
    } catch (error) {
      if (!(error instanceof errors.TimeoutError)) throw error
    }
  })
}

let queue: Promise<unknown> = Promise.resolve()

function enqueue<T>(work: () => Promise<T>) {
  const result = queue.then(work)
  queue = result.catch(() => undefined)
  return result
}

function captureThumbnail(html: string, sourceOrigin: string) {
  return enqueue(() => capture(html, sourceOrigin)).catch((error: Error) => {
    console.warn('Could not create a project thumbnail:', error.message.split('\n')[0])
    return null
  })
}

const thumbnailOrigin = 'https://review-thumbnail.invalid'
const thumbnailPolicy = ["default-src 'none'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self' data:", "media-src 'self' blob:", "connect-src 'self'",
  "base-uri 'none'", "form-action 'none'"].join('; ')

function captureArtifact(versionId: string) {
  return renderThumbnail(async (page) => {
    await page.routeWebSocket('**/*', (socket) => socket.close())
    await page.route('**/*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      let path: string
      try { path = decodeURIComponent(url.pathname.slice(1)) } catch { await route.abort(); return }
      if (request.method() !== 'GET' || url.origin !== thumbnailOrigin || (request.isNavigationRequest() && path !== 'index.html')) {
        await route.abort()
        return
      }
      const file = await versionFile(versionId, path)
      if (!file) {
        await route.fulfill({ status: 404, body: '' })
        return
      }
      await route.fulfill({ contentType: file.media_type, body: Buffer.from(file.content),
        headers: { 'Content-Security-Policy': thumbnailPolicy, 'X-Content-Type-Options': 'nosniff' } })
    })
    const response = await page.goto(thumbnailOrigin + '/index.html', { waitUntil: 'load', timeout: 7000 })
    if (!response?.ok()) throw new Error('The version entry page is unavailable.')
  }, true)
}

const pendingArtifacts = new Map<string, Promise<void>>()

export async function captureVersionThumbnail(versionId: string): Promise<void> {
  const artifactId = (await db.prepare(`SELECT artifact_id FROM page_versions WHERE id = ? AND artifact_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM artifact_thumbnails WHERE artifact_id = page_versions.artifact_id)`).get(versionId))?.artifact_id
  if (typeof artifactId !== 'string') return
  const pending = pendingArtifacts.get(artifactId)
  if (pending) return pending
  const result = enqueue(async () => {
    const thumbnail = await captureArtifact(versionId)
    await db.prepare('INSERT OR IGNORE INTO artifact_thumbnails (artifact_id, content) VALUES (?, ?)').run(artifactId, thumbnail)
  }).catch((error: Error) => {
    console.warn('Could not create a version thumbnail:', error.message.split('\n')[0])
  }).finally(() => pendingArtifacts.delete(artifactId))
  pendingArtifacts.set(artifactId, result)
  return result
}

export function scheduleThumbnailCapture(work: () => Promise<void>) {
  const pending = work().catch((error: Error) => {
    console.warn('Could not finish project thumbnails:', error.message.split('\n')[0])
  })
  if (vercel) waitUntil(pending)
}

export async function ensureProjectThumbnail(projectId: string) {
  const project = await findProjectThumbnail(projectId)
  if (!project) return null
  // A visible card can generate a missing image for an older project on demand.
  if (project.missing_version_id) {
    await captureVersionThumbnail(project.missing_version_id)
  } else if (!project.thumbnail && project.has_snapshot) {
    await captureImportedThumbnails([project.preview_id])
  } else {
    return project.thumbnail
  }
  return (await findProjectThumbnail(projectId))?.thumbnail
}

export async function backfillThumbnails() {
  if (vercel) return
  const versions = await db.prepare(`SELECT MIN(v.id) AS id FROM page_versions v JOIN projects p ON p.active_version_id = v.id
    WHERE p.deleted_at IS NULL AND v.artifact_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM artifact_thumbnails t WHERE t.artifact_id = v.artifact_id)
    GROUP BY v.artifact_id`).all()
  for (const { id } of versions) await captureVersionThumbnail(id as string)
  const previews = await db.prepare(`
    SELECT id FROM previews WHERE snapshot_html IS NOT NULL AND thumbnail IS NULL
    AND EXISTS (SELECT 1 FROM projects WHERE preview_id = previews.id AND deleted_at IS NULL)
  `).all()
  await captureImportedThumbnails(previews.map(({ id }) => id as string))
}

const pendingSnapshots = new Map<string, Promise<void>>()

async function captureImportedThumbnail(id: string) {
  const snapshot = await findSnapshot(id)
  if (!snapshot) return
  const sourceOrigin = publicHttpsUrl(snapshot.source_url)?.origin
  if (!sourceOrigin || !isImportOrigin(sourceOrigin)) return
  const thumbnail = await captureThumbnail(snapshot.snapshot_html, sourceOrigin)
  if (thumbnail) await db.prepare('UPDATE previews SET thumbnail = ? WHERE id = ? AND thumbnail IS NULL').run(thumbnail, id)
}

export async function captureImportedThumbnails(ids: string[]) {
  for (const id of ids) {
    let pending = pendingSnapshots.get(id)
    if (!pending) {
      pending = captureImportedThumbnail(id).finally(() => pendingSnapshots.delete(id))
      pendingSnapshots.set(id, pending)
    }
    await pending
  }
}
