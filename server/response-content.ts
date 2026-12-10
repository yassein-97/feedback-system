import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Response } from 'express'
import { vercel } from './config.ts'

export async function sendContent(res: Response, body: Buffer | string) {
  if (!vercel || Buffer.byteLength(body) <= 4_000_000) {
    res.send(body)
    return
  }

  if (res.req.method === 'HEAD') {
    res.end()
    return
  }

  const bytes = typeof body === 'string' ? Buffer.from(body) : body
  await pipeline(Readable.from((function* () {
    for (let offset = 0; offset < bytes.length; offset += 64 * 1024) {
      yield bytes.subarray(offset, offset + 64 * 1024)
    }
  })()), res)
}
