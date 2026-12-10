import type { IncomingMessage, ServerResponse } from 'node:http'
import { app } from '../server/app.ts'

export const config = { supportsResponseStreaming: true }

const apiPath = /^\/(?:api|previews)(?:\/[^?#\\\s]*)?$/

export default function handler(req: IncomingMessage, res: ServerResponse) {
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
  app(req, res)
}
