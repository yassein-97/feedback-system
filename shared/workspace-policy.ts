export function readPreviewImportOrigins(value = '*') {
  const configured = value.trim()
  if (configured === '*') return null
  return configured.split(',').map((value) => value.trim()).filter(Boolean).map((value) => {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('PREVIEW_IMPORT_ORIGINS must be *, empty, or a list of HTTPS origins without paths.')
    }
    return url.origin
  })
}

export function workspaceContentSecurityPolicy(importOrigins: string[] | null, googleEnabled: boolean) {
  const google = googleEnabled ? ' https://accounts.google.com/gsi/' : ''
  const allowedFrames = importOrigins ?? ['https:']
  return [
    "default-src 'self'", "base-uri 'self'", "img-src 'self' blob:",
    "script-src 'self'" + (google && google + 'client'), "style-src 'self' 'unsafe-inline'" + (google && google + 'style'),
    ["frame-src 'self'", ...allowedFrames].join(' ') + google,
    "connect-src 'self'" + google + (google && ' https://accounts.google.com/o/fedcm/'),
    "frame-ancestors 'none'", "object-src 'none'", "form-action 'self'",
  ].join('; ')
}

export function workspaceDocumentHeaders(googleEnabled: boolean): Record<string, string> {
  return {
    'Cache-Control': 'no-cache',
    'Referrer-Policy': googleEnabled ? 'strict-origin-when-cross-origin' : 'no-referrer',
    ...(googleEnabled ? { 'Cross-Origin-Opener-Policy': 'same-origin-allow-popups' } : {}),
  }
}
