import { createHash } from 'node:crypto'
import type { Store } from 'express-rate-limit'
import { vercel } from './config.ts'
import { db } from './database.ts'

export function sharedRateLimits(scope: string): Store | undefined {
  if (!vercel) return undefined

  let windowMs = 0
  let nextCleanup = 0
  const keyHash = (key: string) => createHash('sha256').update(key).digest('hex')
  return {
    init(options) { windowMs = options.windowMs },
    async increment(key) {
      const now = Date.now()
      if (now >= nextCleanup) {
        nextCleanup = now + 60_000
        await db.prepare('DELETE FROM request_rate_limits WHERE reset_at <= ?').run(now)
      }
      const row = await db.prepare(`INSERT INTO request_rate_limits (scope, client_hash, hits, reset_at) VALUES (?, ?, 1, ?)
        ON CONFLICT (scope, client_hash) DO UPDATE SET
          hits = CASE WHEN reset_at <= ? THEN 1 ELSE hits + 1 END,
          reset_at = CASE WHEN reset_at <= ? THEN excluded.reset_at ELSE reset_at END
        RETURNING hits, reset_at`).get(scope, keyHash(key), now + windowMs, now, now)
      if (!row) throw new Error('Could not record a request rate limit.')
      return { totalHits: Number(row.hits), resetTime: new Date(Number(row.reset_at)) }
    },
    async decrement(key) {
      await db.prepare('UPDATE request_rate_limits SET hits = MAX(hits - 1, 0) WHERE scope = ? AND client_hash = ?')
        .run(scope, keyHash(key))
    },
    async resetKey(key) {
      await db.prepare('DELETE FROM request_rate_limits WHERE scope = ? AND client_hash = ?').run(scope, keyHash(key))
    },
  }
}
