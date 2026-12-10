import { createHmac, randomBytes } from 'node:crypto'
import type { Request, Response } from 'express'
import { cookieOptions, cookieToken, hash, isOwner, isOwnerSessionHash } from './auth.ts'
import { origin } from './config.ts'
import { db } from './database.ts'
import { ApiError } from './http.ts'
import { activeGrant, activeGrantSession, grantSessionHash } from './review-access.ts'
import { addReviewBridge, versionPreviewFile } from './version-artifacts.ts'

const signingKey = randomBytes(32)
const sessionAge = 15 * 60_000
const tokenPattern = /^[A-Za-z0-9_-]{43}$/
const timeBucket = () => Math.floor(Date.now() / sessionAge)

export function previewTicket(req: Request, res: Response, pageId: string, versionId: string, grant: string | null,
  browser: string | null, legacyPreviewId?: string,
) {
  const owner = grant === null ? cookieToken(req) : null
  const unlock = grant ? grantSessionHash(req, grant) : null
  const bucket = timeBucket()
  const ticket = createHmac('sha256', signingKey).update(JSON.stringify([pageId, versionId, owner, grant, unlock, browser, bucket])).digest('base64url')
  db.prepare('DELETE FROM preview_sessions WHERE expires_at <= ?').run(Date.now())
  db.prepare(`INSERT OR IGNORE INTO preview_sessions (token_hash,page_id,version_id,grant_hash,unlock_session,owner_session,expires_at)
    VALUES (?,?,?,?,?,?,?)`).run(hash(ticket), pageId, versionId, grant ?? '', unlock, owner ? hash(owner) : null, (bucket + 2) * sessionAge)
  if (legacyPreviewId) {
    const name = legacyCookieName(legacyPreviewId)
    if (cookieToken(req, name) !== ticket) res.cookie(name, ticket, { ...cookieOptions, maxAge: sessionAge * 2 })
    return undefined
  }
  return `/previews/_versions/${versionId}/${ticket}/`
}

function legacyCookieName(id: string) { return 'rmc_preview_' + hash(id).slice(0, 16) }

function session(ticket: string) {
  return db.prepare(`SELECT s.page_id,s.version_id,s.grant_hash,s.unlock_session,s.owner_session,p.preview_id,
    p.active_version_id,v.activated_at FROM preview_sessions s JOIN projects p ON p.id = s.page_id
    JOIN page_versions v ON v.id = s.version_id WHERE s.token_hash = ? AND s.expires_at > ? AND p.deleted_at IS NULL`)
    .get(hash(ticket), Date.now()) as { page_id: string; version_id: string; grant_hash: string; unlock_session: string | null;
      owner_session: string | null; preview_id: string; active_version_id: string | null; activated_at: string | null } | undefined
}

function allowed(row: NonNullable<ReturnType<typeof session>>) {
  return row.owner_session ? isOwnerSessionHash(row.owner_session) : Boolean(row.activated_at
    && activeGrant(row.grant_hash, row.page_id) && (!row.unlock_session || activeGrantSession(row.unlock_session, row.grant_hash)))
}

export function authorizeLegacyPreview(req: Request, previewId: string) {
  if (isOwner(req)) {
    if (previewId.startsWith('import-') && db.prepare(`SELECT 1 FROM previews v WHERE v.id = ? AND v.source_url IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.preview_id = v.id AND p.deleted_at IS NULL)`
    ).get(previewId)) throw new ApiError(404, 'Preview not available.')
    return
  }
  const ticket = cookieToken(req, legacyCookieName(previewId))
  const row = ticket && session(ticket)
  if (!row || row.preview_id !== previewId || row.version_id !== row.active_version_id || !allowed(row)) {
    throw new ApiError(404, 'Preview not available.')
  }
}

export function serveVersionFile(req: Request, res: Response) {
  const { versionId, ticket, asset } = req.params
  if (typeof ticket !== 'string' || !tokenPattern.test(ticket) || typeof versionId !== 'string') throw new ApiError(404, 'Preview not available.')
  const row = session(ticket)
  if (!row || row.version_id !== versionId || !allowed(row)) throw new ApiError(404, 'Preview link expired or is unavailable. Reload the review.')
  const path = Array.isArray(asset) ? asset.join('/') : typeof asset === 'string' ? asset : ''
  const file = versionPreviewFile(versionId, path)
  if (!file) throw new ApiError(404, 'Preview file not found.')
  const html = file.media_type.startsWith('text/html')
  const scope = `${origin}/previews/_versions/${versionId}/${ticket}/`
  res.set({ 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*',
    'Content-Security-Policy': [
      'sandbox allow-scripts', "default-src 'none'", "base-uri 'none'", "frame-ancestors 'self'",
      `script-src 'unsafe-inline' ${scope}`, `style-src 'unsafe-inline' ${scope}`, `img-src ${scope} data: blob:`,
      `font-src ${scope} data:`, `media-src ${scope} blob:`, `connect-src ${scope}`, "form-action 'none'",
    ].join('; '),
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  })
  const content = Buffer.from(file.content)
  res.type(file.media_type).send(html && !path ? addReviewBridge(content, origin) : content)
}
