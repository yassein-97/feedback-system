import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { Request, Response } from 'express'
import { db, transaction } from './database.ts'
import { ownerEmail, passwordHash, production } from './config.ts'

const deriveKey = promisify(scrypt)
const sessionAge = 12 * 60 * 60 * 1000
const cookieName = production ? '__Host-margin_session' : 'margin_session'
const guestCookie = production ? '__Host-rmc_guest' : 'rmc_guest'
export const cookieOptions = { httpOnly: true, secure: production, sameSite: 'lax' as const, path: '/' }
export const tokenPattern = /^[A-Za-z0-9_-]{43}$/
export const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const newToken = () => randomBytes(32).toString('base64url')
const accountKey = hash(ownerEmail + '\n' + passwordHash)

export async function passwordMatches(password: string) {
  return matchesPassword(password, passwordHash!)
}

export async function matchesPassword(password: string, encoded: string) {
  const [, salt, digest] = encoded.split(':')
  const key = await deriveKey(password, Buffer.from(salt, 'hex'), 64) as Buffer
  return timingSafeEqual(key, Buffer.from(digest, 'hex'))
}

export async function encodePassword(password: string) {
  const salt = randomBytes(16)
  const key = await deriveKey(password, salt, 64) as Buffer
  return 'scrypt:' + salt.toString('hex') + ':' + key.toString('hex')
}

export function cookieToken(req: Request, name = cookieName) {
  const token = req.headers.cookie?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(name + '='))?.slice(name.length + 1)
  return token && tokenPattern.test(token) ? token : null
}

export async function isOwner(req: Request) {
  const token = cookieToken(req)
  return Boolean(token && await isOwnerSessionHash(hash(token)))
}

export async function isOwnerSessionHash(tokenHash: string) {
  return Boolean(await db.prepare(
    'SELECT 1 FROM owner_sessions WHERE token_hash = ? AND account_key = ? AND expires_at > ?',
  ).get(tokenHash, accountKey, Date.now()))
}

export async function closeSession(req: Request, res: Response) {
  const token = cookieToken(req)
  if (token) await db.prepare('DELETE FROM owner_sessions WHERE token_hash = ?').run(hash(token))
  res.clearCookie(cookieName, cookieOptions)
}

export async function openSession(req: Request, res: Response) {
  const previous = cookieToken(req)
  const token = newToken()
  const now = Date.now()
  await transaction(async () => {
    if (previous) await db.prepare('DELETE FROM owner_sessions WHERE token_hash = ?').run(hash(previous))
    await db.prepare('DELETE FROM owner_sessions WHERE expires_at <= ? OR account_key != ?').run(now, accountKey)
    await db.prepare('INSERT INTO owner_sessions VALUES (?, ?, ?)').run(hash(token), accountKey, now + sessionAge)
  })
  res.cookie(cookieName, token, { ...cookieOptions, maxAge: sessionAge })
}

export function guestIdentity(req: Request, res?: Response) {
  const existing = cookieToken(req, guestCookie)
  if (existing) return hash(existing)
  if (!res) return null
  const token = newToken()
  res.cookie(guestCookie, token, { ...cookieOptions, maxAge: 365 * 24 * 60 * 60 * 1000 })
  return hash(token)
}

export function bearerHash(req: Request) {
  const authorization = req.get('Authorization') || ''
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : ''
  return tokenPattern.test(token) ? hash(token) : null
}
