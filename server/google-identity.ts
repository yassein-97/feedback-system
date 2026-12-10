import { OAuth2Client } from 'google-auth-library'
import type { Request, Response } from 'express'
import { limits } from '../shared/review.ts'
import { cookieOptions, cookieToken, hash, newToken } from './auth.ts'
import { googleClientId, production } from './config.ts'
import { db, transaction } from './database.ts'
import { ApiError } from './http.ts'

const verifier = new OAuth2Client()
const cookie = production ? '__Host-rmc_google' : 'rmc_google'
const sessionAge = 30 * 24 * 60 * 60_000
const nonceAge = 10 * 60_000

export type GoogleGuest = { subject_hash: string; display_name: string; email_hash?: string | null }

export function reviewerEmailHash(email: string) {
  return hash('google-email\n' + email.trim().toLowerCase())
}

export async function googleGuest(req: Request) {
  const token = cookieToken(req, cookie)
  if (!googleClientId || !token) return undefined
  return await db.prepare(`
    SELECT subject_hash, display_name, email_hash FROM google_guest_sessions
    WHERE token_hash = ? AND client_id = ? AND expires_at > ?
  `).get(hash(token), googleClientId, Date.now()) as GoogleGuest | undefined
}

export async function issueGoogleNonce(projectId: string, guestHash: string) {
  const nonce = newToken()
  await transaction(async () => {
    await db.prepare('DELETE FROM google_guest_nonces WHERE expires_at <= ?').run(Date.now())
    await db.prepare('INSERT INTO google_guest_nonces VALUES (?, ?, ?, ?)')
      .run(hash(nonce), guestHash, projectId, Date.now() + nonceAge)
  })
  return nonce
}

export async function verifyGoogleCredential(credential: unknown) {
  if (!googleClientId || typeof credential !== 'string' || !credential || credential.length > 8192) {
    throw new ApiError(400, 'Google sign-in could not be completed.')
  }
  let payload
  try {
    const ticket = await verifier.verifyIdToken({ idToken: credential, audience: googleClientId })
    payload = ticket.getPayload()
  } catch {
    throw new ApiError(400, 'Google could not verify this sign-in. Try again.')
  }
  const nonce = payload?.nonce
  const name = payload?.name?.trim().slice(0, limits.name)
  if (!payload?.sub || !name || typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(nonce)) {
    throw new ApiError(400, 'Google did not return a usable name. Try again.')
  }
  const email = payload.email?.trim().toLowerCase()
  // Google is authoritative for Gmail and managed Workspace addresses.
  const emailHash = email && payload.email_verified && (email.endsWith('@gmail.com') || payload.hd)
    ? reviewerEmailHash(email)
    : null
  return { subject: hash('google\n' + payload.sub), name, nonce, emailHash }
}

export async function connectGoogleGuest(req: Request, res: Response, projectId: string, guestHash: string,
  identity: Awaited<ReturnType<typeof verifyGoogleCredential>>,
) {
  const token = newToken()
  const previous = cookieToken(req, cookie)
  await transaction(async () => {
    const matched = await db.prepare(`
      DELETE FROM google_guest_nonces WHERE nonce_hash = ? AND guest_hash = ? AND project_id = ? AND expires_at > ?
    `).run(hash(identity.nonce), guestHash, projectId, Date.now())
    if (!matched.changes) throw new ApiError(400, 'This sign-in expired. Reopen Google sign-in and try again.')
    await db.prepare('DELETE FROM google_guest_sessions WHERE expires_at <= ?').run(Date.now())
    if (previous) await db.prepare('DELETE FROM google_guest_sessions WHERE token_hash = ?').run(hash(previous))
    await db.prepare(`
      INSERT INTO google_guest_sessions (token_hash, client_id, subject_hash, display_name, expires_at, email_hash)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(hash(token), googleClientId!, identity.subject, identity.name, Date.now() + sessionAge, identity.emailHash)
  })
  res.cookie(cookie, token, { ...cookieOptions, maxAge: sessionAge })
}

export async function disconnectGoogleGuest(req: Request, res: Response) {
  const token = cookieToken(req, cookie)
  if (token) await db.prepare('DELETE FROM google_guest_sessions WHERE token_hash = ?').run(hash(token))
  res.clearCookie(cookie, cookieOptions)
}
