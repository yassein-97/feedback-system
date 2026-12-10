import { createHmac, timingSafeEqual } from 'node:crypto'
import { importOrigins, origin, passwordHash } from './config.ts'
import { fetchPublicPreview, publicHttpsUrl } from './public-preview-fetch.ts'

const allowedOrigins = new Set([
  ...importOrigins ?? [], 'https://fonts.googleapis.com', 'https://fonts.gstatic.com', 'https://cdnjs.cloudflare.com',
  'https://cdn.jsdelivr.net', 'https://unpkg.com', 'https://use.fontawesome.com',
  ...(process.env.PREVIEW_ICON_ASSET_ORIGINS ?? '').split(',').map((value) => value.trim()).filter(Boolean),
])
const fontExtension = /\.(?:woff2?|otf|ttf|ttc)$/i
const cache = new Map<string, { expires: number; data: Promise<Buffer | null> }>()
const cacheAge = 5 * 60_000
export const publishedAssetRetryAge = 15_000

export function publishedAsset(value: string, base?: URL, pageOrigin?: string) {
  const url = publicHttpsUrl(value, base)
  if (url && (url.origin === pageOrigin || allowedOrigins.has(url.origin))) return url
}

async function readAsset(url: URL, limit: number, accept: string, types: string[]) {
  try {
    const response = await fetchPublicPreview(url, {
      signal: AbortSignal.timeout(5000), headers: { Accept: accept },
    })
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if (!response.ok || !response.body || (types.length && (!type || !types.includes(type)))
      || Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel()
      return null
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) return Buffer.concat(chunks)
        size += value.byteLength
        if (size > limit) {
          await reader.cancel()
          return null
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
  } catch {
    return null
  }
}

const assetOptions = {
  // Public sites can bundle their icon font declarations into a single theme stylesheet.
  css: { limit: 2 * 1024 * 1024, accept: 'text/css', types: ['text/css'] },
  svg: { limit: 2 * 1024 * 1024, accept: 'image/svg+xml', types: ['image/svg+xml', 'application/xml', 'text/xml'] },
  font: { limit: 2 * 1024 * 1024, accept: 'font/*,application/octet-stream', types: [] },
}

export function loadPublishedAsset(url: URL, kind: keyof typeof assetOptions, pageOrigin?: string) {
  if (!publishedAsset(url.href, undefined, pageOrigin)) return Promise.resolve(null)
  const key = kind + ':' + url.href
  const cached = cache.get(key)
  if (cached && cached.expires > Date.now()) return cached.data
  if (cache.size >= 48) cache.delete(cache.keys().next().value!)
  const options = assetOptions[kind]
  const data = readAsset(url, options.limit, options.accept, options.types)
  const entry = { expires: Date.now() + cacheAge, data }
  cache.set(key, entry)
  void data.then((bytes) => { if (!bytes && cache.get(key) === entry) entry.expires = Date.now() + publishedAssetRetryAge })
  return data
}

function signFont(encoded: string) {
  return createHmac('sha256', passwordHash!).update('preview-font:' + encoded).digest('base64url')
}

export function fontPreviewUrl(url: URL) {
  if (!fontExtension.test(url.pathname)) return
  const font = new URL(url)
  font.hash = ''
  const encoded = Buffer.from(font.href).toString('base64url')
  return origin + '/previews/_fonts/' + encoded + '.' + signFont(encoded) + url.hash
}

export async function readPreviewFont(ticket: string) {
  const match = /^([A-Za-z0-9_-]{1,2731})\.([A-Za-z0-9_-]{43})$/.exec(ticket)
  if (!match || !timingSafeEqual(Buffer.from(match[2]), Buffer.from(signFont(match[1])))) return
  const url = publicHttpsUrl(Buffer.from(match[1], 'base64url').toString('utf8'))
  if (!url || !fontExtension.test(url.pathname)) return
  const bytes = await loadPublishedAsset(url, 'font', importOrigins === null ? url.origin : undefined)
  if (!bytes || bytes.length < 12) return

  const tag = bytes.toString('ascii', 0, 4)
  const type = tag === 'wOF2' ? 'font/woff2' : tag === 'wOFF' ? 'font/woff'
    : tag === 'OTTO' ? 'font/otf' : tag === 'ttcf' ? 'font/collection'
      : tag === 'true' || bytes.readUInt32BE(0) === 0x00010000 ? 'font/ttf' : null
  if (type) return { bytes, type }
}
