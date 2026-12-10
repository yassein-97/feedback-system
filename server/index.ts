import express from 'express'
import type { ErrorRequestHandler } from 'express'
import { resolve } from 'node:path'
import { workspaceContentSecurityPolicy, workspaceDocumentHeaders } from '../shared/workspace-policy.ts'
import { api, previews } from './api.ts'
import { formFrameOrigins, googleClientId, host, importOrigins, origin, port, previewsDir, production, reviewBridgeFile } from './config.ts'
import { ApiError } from './http.ts'
import { backfillThumbnails } from './thumbnails.ts'
import { hasFormPreview, interactivePreview, snapshotPreview } from './interactive-preview.ts'
import { readPreviewFont } from './preview-assets.ts'
import { correlateRequest } from './audit.ts'
import { authorizeLegacyPreview, serveVersionFile } from './preview-access.ts'

const app = express()
const parseApiJson = express.json({ limit: '24kb' })
const parseProjectJson = express.json({ limit: '512kb' })
app.disable('x-powered-by')
if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY)

app.use((_req, res, next) => {
  res.set({
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
  })
  next()
})

app.use('/api', correlateRequest, (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (['POST', 'PATCH', 'DELETE'].includes(req.method) && req.get('Origin') !== origin) {
    throw new ApiError(403, 'Request origin does not match the app.')
  }
  const parse = req.method === 'POST' && /^\/portfolios\/?$/.test(req.path) ? parseProjectJson : parseApiJson
  parse(req, res, next)
}, api, (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' })
})

app.get('/previews/_versions/:versionId/:ticket/{*asset}', serveVersionFile)

for (const preview of previews) {
  app.use('/previews/' + preview.id,
    (req, _res, next) => { authorizeLegacyPreview(req, preview.id); next() },
    express.static(resolve(previewsDir, preview.id), { dotfiles: 'ignore', maxAge: 0 }))
}
app.get('/previews/_fonts/:ticket', async (req, res) => {
  const font = await readPreviewFont(req.params.ticket)
  if (!font) throw new ApiError(404, 'Preview font not found.')
  res.set({
    'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin',
    'Cache-Control': 'public, max-age=300',
  }).type(font.type).send(font.bytes)
})
app.get('/previews/:previewId/interactive/forms/', async (req, res) => {
  const { previewId } = req.params
  authorizeLegacyPreview(req, previewId)
  if (!hasFormPreview(previewId)) throw new ApiError(404, 'This preview has no supported form embed.')
  const markup = await interactivePreview(previewId, true)
  // A data document stays opaque with allow-same-origin, while its provider frames keep their own origins.
  // Only base64 publisher bytes enter the trusted wrapper, which supplies their inherited CSP.
  const encoded = Buffer.from(markup).toString('base64')
  res.set({
    'Cache-Control': 'no-store',
    'Content-Security-Policy': [
      "default-src 'none'", 'base-uri https:', "frame-ancestors 'self'",
      "script-src 'unsafe-inline' 'unsafe-eval' https: " + origin,
      "style-src 'unsafe-inline' https: " + origin, 'img-src https: data: blob:', 'font-src https: data: ' + origin,
      "connect-src 'none'", 'media-src https: blob:', 'frame-src data: ' + [...formFrameOrigins].join(' '), "form-action 'none'",
    ].join('; '),
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  }).type('html').send('<!doctype html><html><head><title>Landing page preview</title>'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<style>html,body{height:100%;margin:0;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}</style>'
    + '</head><body><iframe data-review-runtime title="Interactive landing page" referrerpolicy="no-referrer"'
    + ' sandbox="allow-scripts allow-same-origin" src="data:text/html;charset=utf-8;base64,' + encoded + '"></iframe></body></html>')
})
app.get('/previews/:previewId/interactive/', async (req, res) => {
  authorizeLegacyPreview(req, req.params.previewId)
  const html = await interactivePreview(req.params.previewId)
  res.set({
    'Cache-Control': 'no-cache',
    'Content-Security-Policy': [
      'sandbox allow-scripts', "default-src 'none'", 'base-uri https:', "frame-ancestors 'self'",
      "script-src 'unsafe-inline' 'unsafe-eval' https: " + origin,
      "style-src 'unsafe-inline' https: " + origin, 'img-src https: data: blob:', 'font-src https: data: ' + origin,
      'connect-src https:', 'media-src https: blob:', 'frame-src https:', "form-action 'none'",
    ].join('; '),
  }).type('html').send(html)
})
app.get('/previews/:previewId/', async (req, res, next) => {
  if (!req.path.endsWith('/') || !req.params.previewId.startsWith('import-')) return next()
  authorizeLegacyPreview(req, req.params.previewId)
  const snapshot = await snapshotPreview(req.params.previewId)
  if (!snapshot) return next()
  const { markup, formOrigins, sourceOrigin } = snapshot
  res.set({
    'Cache-Control': 'no-cache',
    'Content-Security-Policy': [
      "default-src 'none'", 'base-uri ' + sourceOrigin, "frame-ancestors 'self'",
      "script-src 'none'", "style-src 'unsafe-inline' https: " + origin, 'img-src https: data:', 'font-src https: data: ' + origin,
      'media-src https:', "frame-src " + (formOrigins.length ? formOrigins.join(' ') : "'none'"), "form-action 'none'",
    ].join('; '),
  }).type('html').send(markup)
})
app.use('/previews', (_req, res) => { res.status(404).send('Preview page not found.') })

const dist = resolve('dist')
if (production) {
  const policy = workspaceContentSecurityPolicy(importOrigins, Boolean(googleClientId))
  app.use((_req, res, next) => {
    res.set('Content-Security-Policy', policy)
    next()
  })
}
app.get('/review-bridge.js', (_req, res) => { res.set('Cache-Control', 'no-cache').sendFile(reviewBridgeFile) })
app.use(express.static(dist, { index: false }))
const documentHeaders = workspaceDocumentHeaders(Boolean(googleClientId))
app.get(['/', '/analytics', '/review/:projectId', '/project/:portfolioId', '/client-projects'], (_req, res) => {
  res.set(documentHeaders).sendFile(resolve(dist, 'index.html'))
})

const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error)
    return
  }
  if (error instanceof ApiError) {
    res.status(error.status).json({ error: error.message })
    return
  }
  if (error.status === 400 || error.status === 413) {
    res.status(error.status).json({ error: 'Invalid or oversized request.' })
    return
  }
  console.error(error)
  res.status(500).json({ error: 'The server could not complete the request.' })
}
app.use(handleError)

app.listen(port, host, () => {
  console.log('RMC Design Feedback API listening on ' + host + ':' + port)
  void backfillThumbnails().catch((error) => console.warn('Could not backfill project thumbnails:', error.message))
})
