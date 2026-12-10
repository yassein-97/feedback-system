import type { IncomingMessage, ServerResponse } from 'node:http'
import { ApiError } from '../server/http.ts'

export const config = { supportsResponseStreaming: true }

const apiPath = /^\/(?:api|previews)(?:\/[^?#\\\s]*)?$/

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (url.pathname === '/api/rmc') {
    const paths = url.searchParams.getAll('__rmc_path')
    const path = paths[0]
    if (paths.length !== 1 || !apiPath.test(path) || path === '/api/rmc') {
      res.statusCode = 404
      res.end()
      return
    }
    url.searchParams.delete('__rmc_path')
    req.url = path + url.search
  }
  try {
    const { app } = await import('../server/app.ts')
    app(req, res)
  } catch (error) {
    console.error('Workspace startup failed:', error instanceof Error ? error.stack : 'Unknown error')
    if (res.headersSent) {
      res.destroy()
      return
    }
    const message = error instanceof ApiError && error.status === 503 ? error.message
      : 'The server could not start. Check the Vercel runtime logs for this request.'
    res.writeHead(503, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: message }))
  }
}
