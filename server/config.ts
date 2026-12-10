import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Preview } from '../shared/review.ts'
import { readPreviewImportOrigins } from '../shared/workspace-policy.ts'
import { ApiError } from './http.ts'

export const production = process.env.NODE_ENV === 'production'
export const vercel = process.env.VERCEL === '1'
const bridgeDirectory = vercel ? 'generated' : 'dist'
export const reviewBridgeFile = resolve((!production && process.env.RMC_DEV_BRIDGE_FILE) || `${bridgeDirectory}/review-bridge.js`)
const vercelDomain = process.env.VERCEL_ENV === 'preview' ? process.env.VERCEL_URL
  : process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL
export const origin = new URL(process.env.APP_ORIGIN || (vercel && vercelDomain ? 'https://' + vercelDomain : 'http://localhost:5173')).origin
export const port = Number(process.env.API_PORT || 3001)
export const host = process.env.API_HOST || '127.0.0.1'
export const previewsDir = resolve(process.env.PREVIEWS_DIR || 'previews')
export const importOrigins = readPreviewImportOrigins(process.env.PREVIEW_IMPORT_ORIGINS)
export const isImportOrigin = (value: string) => importOrigins === null || importOrigins.includes(value)
export const formFrameOrigins = new Set((process.env.PREVIEW_FORM_FRAME_ORIGINS ?? 'https://customer.moovs.app')
  .split(',').map((value) => value.trim()).filter(Boolean).map((value) => {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash || url.origin === origin) {
      throw new Error('PREVIEW_FORM_FRAME_ORIGINS must be a list of external HTTPS origins without paths, or empty.')
    }
    return url.origin
  }))
export const ownerEmail = process.env.OWNER_EMAIL?.trim().toLowerCase()
export const ownerName = process.env.OWNER_NAME?.trim() || 'Project owner'
export const passwordHash = process.env.OWNER_PASSWORD_HASH?.trim()
export const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim() || undefined

const ownerSettings = [
  !ownerEmail && 'OWNER_EMAIL',
  (!passwordHash || !/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash)) && 'OWNER_PASSWORD_HASH',
].filter(Boolean)
if (ownerSettings.length) {
  throw new ApiError(503, `Set ${ownerSettings.join(' and ')} in the server environment. Use the generated scrypt hash as OWNER_PASSWORD_HASH.`)
}

export function loadPreviews(): Preview[] {
  const registry: unknown = JSON.parse(readFileSync(resolve(previewsDir, 'registry.json'), 'utf8'))
  if (!Array.isArray(registry)) throw new Error('Preview registry must be an array.')

  const ids = new Set<string>()
  return registry.map((entry) => {
    const { id, name } = entry ?? {}
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) || ids.has(id)
      || typeof name !== 'string' || !name.trim() || name.length > 100
      || !existsSync(resolve(previewsDir, id, 'index.html'))) {
      throw new Error('Each preview needs a unique lowercase ID, a name, and an index.html.')
    }
    ids.add(id)
    return { id, name: name.trim(), path: '/previews/' + id + '/' }
  })
}
