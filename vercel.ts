import { readPreviewImportOrigins, workspaceContentSecurityPolicy, workspaceDocumentHeaders } from './shared/workspace-policy.ts'

const functionRoutes = ['/api', '/previews'].flatMap((prefix) => [
  { source: prefix, destination: '/api/rmc?__rmc_path=' + prefix },
  { source: prefix + '/(.*)', destination: '/api/rmc?__rmc_path=' + prefix + '/$1' },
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
  buildCommand: 'npm run build && npm run db:migrate',
  build: { env: { NODEJS_HELPERS: '0' } },
  outputDirectory: 'dist',
  functions: {
    'api/rmc.ts': {
      includeFiles: '{previews/**,server/migrations/*.sql,generated/review-bridge.js,node_modules/@sparticuz/chromium/bin/**}',
    },
  },
  rewrites: [
    ...functionRoutes,
    ...workspaceRoutes.map((source) => ({ source, destination: '/index.html' })),
  ],
  headers: [
    ...['/', '/index.html', ...workspaceRoutes, '/review-bridge.js'].map((source) => ({ source, headers: documentHeaders })),
  ],
}
