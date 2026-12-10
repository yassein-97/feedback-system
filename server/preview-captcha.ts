import { defaultTreeAdapter as tree, html } from 'parse5'
import type { DefaultTreeAdapterTypes } from 'parse5'
import { attribute, elements, type HtmlElement } from './preview-html.ts'

type Parent = DefaultTreeAdapterTypes.ParentNode
type CaptchaProvider = 'reCAPTCHA' | 'hCaptcha' | 'Cloudflare Turnstile'

const googleHosts = new Set(['google.com', 'www.google.com', 'recaptcha.google.com',
  'recaptcha.net', 'www.recaptcha.net'])
const hcaptchaScriptHosts = new Set(['js.hcaptcha.com', 'hcaptcha.com', 'www.hcaptcha.com'])
const hcaptchaFrameHosts = new Set(['newassets.hcaptcha.com', 'assets.hcaptcha.com'])
const turnstileHosts = new Set(['challenges.cloudflare.com', 'challenges.cloudflare-cn.com'])
const widgetClasses = new Map<string, CaptchaProvider>([
  ['g-recaptcha', 'reCAPTCHA'],
  ['wpcf7-recaptcha', 'reCAPTCHA'],
  ['h-captcha', 'hCaptcha'],
  ['cf-turnstile', 'Cloudflare Turnstile'],
])
const googleScriptIds = new Set(['wpcf7-recaptcha-controls-js', 'google-recaptcha-js', 'google-recaptcha-js-before',
  'google-recaptcha-js-extra', 'google-recaptcha-js-after'])
const widgetAttributes = new Set(['data-sitekey', 'data-callback', 'data-expired-callback',
  'data-error-callback', 'data-chalexpired-callback', 'data-close-callback', 'data-timeout-callback',
  'data-badge', 'data-size', 'data-theme', 'data-tabindex', 'data-appearance', 'data-execution',
  'data-response-field', 'data-response-field-name'])

function providerUrl(value: string | undefined, source: URL) {
  if (!value) return
  try {
    const url = new URL(value, source)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return url
  } catch { /* Ignore invalid resource URLs. */ }
}

function captchaScript(node: HtmlElement, source: URL): CaptchaProvider | undefined {
  if (googleScriptIds.has(attribute(node, 'id') ?? '')) return 'reCAPTCHA'
  const url = providerUrl(attribute(node, 'src'), source)
  if (!url) return
  const { hostname, pathname } = url
  if ((googleHosts.has(hostname) && /^\/recaptcha\/(?:api|enterprise)\.js$/.test(pathname))
    || (hostname === 'www.gstatic.com' && /^\/recaptcha\/releases\/[^/]+\/recaptcha__[^/]+\.js$/.test(pathname))) {
    return 'reCAPTCHA'
  }
  if (hcaptchaScriptHosts.has(hostname) && pathname === '/1/api.js') return 'hCaptcha'
  if (turnstileHosts.has(hostname) && pathname === '/turnstile/v0/api.js') return 'Cloudflare Turnstile'
}

function captchaFrame(node: HtmlElement, source: URL): CaptchaProvider | undefined {
  const url = providerUrl(attribute(node, 'src'), source)
  if (!url) return
  const { hostname, pathname } = url
  if (googleHosts.has(hostname) && /^\/recaptcha\/(?:api2?|enterprise)\/(?:anchor|bframe|fallback)\/?$/.test(pathname)) {
    return 'reCAPTCHA'
  }
  if (hcaptchaFrameHosts.has(hostname) && pathname.startsWith('/captcha/') && pathname.endsWith('/hcaptcha.html')) {
    return 'hCaptcha'
  }
  if (turnstileHosts.has(hostname) && pathname.startsWith('/cdn-cgi/challenge-platform/')
    && pathname.includes('/turnstile/')) return 'Cloudflare Turnstile'
}

function classes(node: HtmlElement) {
  return (attribute(node, 'class') ?? '').split(/\s+/).filter(Boolean)
}

function insertNotice(node: HtmlElement, provider: CaptchaProvider, classesToKeep: string[], replace: boolean) {
  const parent = node.parentNode
  if (!parent) return
  const compact = attribute(node, 'data-size') === 'compact'
  const width = compact ? 164 : 304
  const note = tree.createElement('span', html.NS.HTML, [
    { name: 'class', value: [...classesToKeep, 'rmc-preview-captcha-notice'].join(' ') },
    { name: 'role', value: 'note' },
    { name: 'style', value: [
      'display:inline-flex', 'flex-direction:column', 'justify-content:center', 'gap:3px',
      'box-sizing:border-box', 'max-width:100%', `width:${width}px`, 'min-height:76px',
      'padding:10px 12px', 'border:1px solid #d4d4d8', 'border-radius:4px',
      'background:#fafafa', 'color:#27272a', 'font:normal 13px/1.35 system-ui,sans-serif',
      'text-align:left', 'white-space:normal',
    ].join(';') },
  ])
  const title = tree.createElement('strong', html.NS.HTML, [])
  tree.insertText(title, provider)
  tree.appendChild(note, title)
  tree.insertText(note, 'Verification and submission are available on the published page.')
  if (replace && node.tagName !== 'iframe') {
    note.attrs.push(...node.attrs.filter(({ name }) => name === 'id' || name === 'data-review-id'))
  }
  tree.insertBefore(parent, note, node)
  if (replace) tree.detachNode(node)
}

export function replaceCaptchaFrame(node: HtmlElement, source: URL) {
  if (node.tagName !== 'iframe' || node.namespaceURI !== html.NS.HTML) return false
  const provider = captchaFrame(node, source)
  if (!provider) return false
  insertNotice(node, provider, [], true)
  return true
}

const renderProviders = new Map<string, CaptchaProvider>([
  ['grecaptcha', 'reCAPTCHA'], ['hcaptcha', 'hCaptcha'], ['turnstile', 'Cloudflare Turnstile'],
])
const scriptTypes = new Set(['', 'module', 'text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript'])

function emptyWidgetContainer(node: HtmlElement) {
  return (node.tagName === 'div' || node.tagName === 'span')
    && node.childNodes.every((child) => tree.isCommentNode(child) || (tree.isTextNode(child) && !child.value.trim()))
}

// Explicit integrations may render into an empty element without any provider classes.
// Match known loaders and literal IDs without executing or editing the page's scripts.
export function explicitCaptchaTargets(document: Parent, source: URL) {
  const available = new Set<CaptchaProvider>()
  const inline: string[] = []
  const ids = new Set<string>()
  const containers = new Set<string>()
  for (const node of elements(document)) {
    if (node.namespaceURI !== html.NS.HTML) continue
    const id = attribute(node, 'id')
    if (id) {
      if (ids.has(id)) containers.delete(id)
      else if (emptyWidgetContainer(node)) containers.add(id)
      ids.add(id)
    }
    if (node.tagName !== 'script') continue
    const provider = captchaScript(node, source)
    if (provider) available.add(provider)
    if (!attribute(node, 'src') && scriptTypes.has(attribute(node, 'type')?.trim().toLowerCase() ?? '')) {
      inline.push(node.childNodes.filter(tree.isTextNode).map((child) => child.value).join(''))
    }
  }

  const targets = new Map<string, CaptchaProvider>()
  if (!available.size || !containers.size) return targets
  const calls = /(?:^|[^\w$.])(?:window\s*\.\s*)?(grecaptcha|hcaptcha|turnstile)(?:\s*\.\s*enterprise)?\s*\.\s*render\s*\(\s*(?:(['"])(#?[\w-]{1,128})\2|document\s*\.\s*getElementById\s*\(\s*(['"])([\w-]{1,128})\4\s*\))\s*,\s*\{/g
  for (const script of inline) {
    for (const [, api, , literal, , elementId] of script.matchAll(calls)) {
      const provider = renderProviders.get(api)
      const id = literal?.replace(/^#/, '') ?? elementId
      if (provider && available.has(provider) && containers.has(id)) targets.set(id, provider)
    }
  }
  return targets
}

export function prepareCaptchaPreview(document: Parent, source: URL, explicit = explicitCaptchaTargets(document, source)) {
  function visit(parent: Parent) {
    for (const node of [...parent.childNodes]) {
      if (!tree.isElementNode(node)) continue
      if (node.namespaceURI === html.NS.HTML) {
        if (node.tagName === 'script' && captchaScript(node, source)) {
          tree.detachNode(node)
          continue
        }
        if (replaceCaptchaFrame(node, source)) continue

        const tokens = classes(node)
        if (tokens.includes('rmc-preview-captcha-notice') || tokens.includes('rmc-preview-captcha-control')) continue
        // The floating badge is part of invisible reCAPTCHA, separate from any protected form control.
        if (tokens.includes('grecaptcha-badge')) {
          tree.detachNode(node)
          continue
        }
        const id = attribute(node, 'id') ?? ''
        const provider = tokens.map((token) => widgetClasses.get(token)).find(Boolean)
          ?? (id === 'g-recaptcha' ? 'reCAPTCHA' : undefined)
          ?? (emptyWidgetContainer(node) ? explicit.get(id) : undefined)
        if (provider) {
          const kept = tokens.filter((token) => !widgetClasses.has(token))
          // Keep the visible form control and its pin. The notice explains where the live control can be used.
          if (node.tagName === 'button' || node.tagName === 'input') {
            insertNotice(node, provider, [], false)
            node.attrs = node.attrs.filter(({ name }) => name !== 'class' && !widgetAttributes.has(name))
            node.attrs.push({ name: 'class', value: [...kept, 'rmc-preview-captcha-control'].join(' ') })
            if (!node.attrs.some(({ name }) => name === 'disabled')) node.attrs.push({ name: 'disabled', value: '' })
          } else if (node.tagName === 'div' || node.tagName === 'span') {
            insertNotice(node, provider, kept, true)
            continue
          }
        }
      }
      visit(node)
    }
  }

  visit(document)
}
