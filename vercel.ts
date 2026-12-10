import { readPreviewImportOrigins, workspaceContentSecurityPolicy, workspaceDocumentHeaders } from './shared/workspace-policy.ts'

const backendValue = process.env.RMC_BACKEND_ORIGIN?.trim()
const backend = backendValue ? URL.parse(backendValue) : null
if (backend?.protocol !== 'https:' || backend.username || backend.password || backend.pathname !== '/' || backend.search || backend.hash) {
  throw new Error('Set RMC_BACKEND_ORIGIN in Vercel to the Express server HTTPS origin. See the README for setup.')
}

const proxyRoutes = ['/api', '/previews'].flatMap((prefix) => [
  { source: prefix, destination: backend.origin + prefix },
  { source: prefix + '/:path(.*)', destination: backend.origin + prefix + '/:path' },
])
const workspaceRoutes = ['/analytics', '/review/:projectId', '/project/:portfolioId', '/client-projects']
  .flatMap((path) => [path, path + '/'])
const googleEnabled = Boolean(process.env.GOOGLE_CLIENT_ID?.trim())
const importOrigins = readPreviewImportOrigins(process.env.PREVIEW_IMPORT_ORIGINS)
const documentHeaders = Object.entries({
  ...workspaceDocumentHeaders(googleEnabled),
  'Content-Security-Policy': workspaceContentSecurityPolicy(importOrigins, googleEnabled),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
}).map(([key, value]) => ({ key, value }))

export const config = {
  framework: 'vite',
  installCommand: 'npm ci',
  buildCommand: 'npm run build',
  outputDirectory: 'dist',
  rewrites: [
    ...proxyRoutes,
    ...workspaceRoutes.map((source) => ({ source, destination: '/index.html' })),
  ],
  headers: [
    ...proxyRoutes.map(({ source }) => ({ source, headers: [{ key: 'x-vercel-enable-rewrite-caching', value: '0' }] })),
    ...['/', '/index.html', ...workspaceRoutes, '/review-bridge.js'].map((source) => ({ source, headers: documentHeaders })),
  ],
}
