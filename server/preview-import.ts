import { defaultTreeAdapter as tree, html, parse, serialize } from 'parse5'
import type { DefaultTreeAdapterTypes } from 'parse5'
import { elementIdPattern } from '../shared/review.ts'
import { formFrameOrigins, isImportOrigin, origin } from './config.ts'
import { ApiError } from './http.ts'
import { attribute as attr, elements } from './preview-html.ts'
import { explicitCaptchaTargets, prepareCaptchaPreview, replaceCaptchaFrame } from './preview-captcha.ts'
import { iconFontStylesheet, isStylesheetLink } from './preview-fonts.ts'
import { formFrameUrl, retainFormFrame } from './preview-forms.ts'
import { embedSvgSprites, sanitizeSnapshotSvg } from './preview-svg.ts'
import { fetchPublicPreview, publicHttpsUrl } from './public-preview-fetch.ts'

type Element = DefaultTreeAdapterTypes.Element
type Parent = DefaultTreeAdapterTypes.ParentNode

const maxHtmlBytes = 4 * 1024 * 1024
const allowedTags = new Set((
  'html head body title style link main header footer nav section article aside address div span p h1 h2 h3 h4 h5 h6 '
  + 'blockquote q strong em b i u small s del ins sub sup mark abbr cite code pre kbd samp var time data br wbr hr '
  + 'a img picture source figure figcaption video audio track ul ol li dl dt dd '
  + 'table caption colgroup col thead tbody tfoot tr td th '
  + 'form fieldset legend label input button select option optgroup textarea output meter progress details summary'
).split(' '))
const unanchored = new Set('html head body title style link span br wbr source track colgroup col option optgroup'.split(' '))
const allowedAttrs = new Set((
  'class id title style lang dir role hidden inert tabindex accesskey width height alt loading decoding '
  + 'rel media type sizes srcset controls loop autoplay muted playsinline poster kind srclang label '
  + 'for name value placeholder checked selected disabled readonly required multiple pattern min max step maxlength minlength '
  + 'rows cols size colspan rowspan scope span start reversed open autocomplete inputmode'
).split(' '))

function sourceUrl(input: string, base?: URL) {
  const url = publicHttpsUrl(input, base)
  if (!url) throw new ApiError(400, 'Enter a public HTTPS landing page URL without login credentials.')
  if (!isImportOrigin(url.origin)) throw new ApiError(400, 'This landing page domain is outside the workspace’s allowed origins.')
  url.hash = ''
  return url
}

export async function fetchPreviewPage(input: string, cancellation?: AbortSignal) {
  let url = sourceUrl(input)
  const timeout = AbortSignal.timeout(15_000)
  const signal = cancellation ? AbortSignal.any([cancellation, timeout]) : timeout
  let response: Response | undefined

  try {
    for (let redirects = 0; redirects <= 3; redirects += 1) {
      response = await fetchPublicPreview(url, { headers: { Accept: 'text/html' }, signal })
      if (response.status < 300 || response.status >= 400) break
      const destination = response.headers.get('location')
      await response.body?.cancel()
      if (!destination || redirects === 3) throw new Error('Redirect limit reached')
      url = sourceUrl(destination, url)
    }
    if (!response?.ok || !/^text\/html(?:\s*;|$)/i.test(response.headers.get('content-type') || '') || !response.body) {
      await response?.body?.cancel()
      throw new Error('Expected an HTML response')
    }
    const chunks: Uint8Array[] = []
    let bytes = 0
    const reader = response.body.getReader()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > maxHtmlBytes) {
          await reader.cancel().catch(() => {})
          throw new ApiError(413, 'This page exceeds the 4 MB preview limit.')
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    return { url, html: Buffer.concat(chunks).toString('utf8') }
  } catch (error) {
    if (error instanceof ApiError && error.status === 413) throw error
    throw new ApiError(502, 'Could not load this landing page. Check that the URL opens publicly and try again.')
  }
}

function setAttr(element: Element, name: string, value: string) {
  const existing = element.attrs.find((attribute) => attribute.name === name)
  if (existing) existing.value = value
  else element.attrs.push({ name, value })
}

function snapshotElement(node: DefaultTreeAdapterTypes.ChildNode): node is Element {
  return tree.isElementNode(node) && node.namespaceURI === html.NS.HTML && allowedTags.has(node.tagName)
    && (node.tagName !== 'link' || isStylesheetLink(node))
    && (node.tagName !== 'input' || attr(node, 'type')?.toLowerCase() !== 'hidden')
}

function mayHaveSnapshotForm(markup: string) {
  return formFrameOrigins.size > 0 && /<iframe[\s/>]/i.test(markup)
}

function hasForm(parent: Parent, source: URL): boolean {
  return parent.childNodes.some((node) => tree.isElementNode(node)
    && (Boolean(formFrameUrl(node, source)) || (snapshotElement(node) && hasForm(node, source))))
}

export function hasSnapshotForm(markup: string, source: URL) {
  return mayHaveSnapshotForm(markup) && hasForm(parse(markup), source)
}

function isTarget(node: Element) {
  return !unanchored.has(node.tagName) || Boolean(attr(node, 'data-review-id'))
}

function identifyTargets(targets: Element[]) {
  const identified = new Set<string>()
  for (const node of targets) {
    const stable = attr(node, 'data-review-id')
    if (stable && elementIdPattern.test(stable) && !identified.has(stable)) {
      identified.add(stable)
    } else {
      node.attrs = node.attrs.filter(({ name }) => name !== 'data-review-id')
    }
  }
  targets.forEach((node, index) => {
    if (attr(node, 'data-review-id')) return
    let id = 'snapshot-' + (index + 1)
    while (identified.has(id)) id += '-page'
    identified.add(id)
    setAttr(node, 'data-review-id', id)
  })
}

function assetUrl(value: string, base: URL) {
  try {
    const url = new URL(value, base)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch { /* Leave invalid resources out of the preview. */ }
}

export function prepareSnapshot(source: { url: URL; html: string }, previewPath: string, formOrigins?: Set<string>) {
  const document = parse(source.html)
  const captchaTargets = explicitCaptchaTargets(document, source.url)
  const targets: Element[] = []
  let head: Element | undefined
  let name = ''

  function clean(parent: Parent) {
    for (const node of [...parent.childNodes]) {
      if (tree.isTextNode(node) || tree.isDocumentTypeNode(node)) continue
      if (tree.isElementNode(node) && replaceCaptchaFrame(node, source.url)) continue
      if (formOrigins && tree.isElementNode(node)) {
        const formOrigin = retainFormFrame(node, source.url)
        if (formOrigin) { formOrigins.add(formOrigin); continue }
      }
      if (tree.isElementNode(node) && node.namespaceURI === html.NS.SVG && node.tagName === 'svg') {
        sanitizeSnapshotSvg(node)
        continue
      }
      if (!snapshotElement(node)) {
        tree.detachNode(node)
        continue
      }

      const { tagName } = node
      const destination = attr(node, 'href')?.trim()
      const sourceAttr = attr(node, 'src')
      node.attrs = node.attrs.filter(({ name }) =>
        allowedAttrs.has(name) || name.startsWith('aria-') || name === 'data-review-id')
      if (tagName === 'head') head = node
      if (tagName === 'title') name = node.childNodes.filter(tree.isTextNode).map((child) => child.value).join('').trim()
      if (tagName === 'a' && destination) {
        if (destination.startsWith('#')) {
          setAttr(node, 'href', new URL(previewPath + destination, origin).href)
        } else {
          const safe = assetUrl(destination, source.url)
          if (safe) {
            setAttr(node, 'href', safe)
            setAttr(node, 'target', '_blank')
            setAttr(node, 'rel', 'noopener noreferrer')
          }
        }
      }
      if (tagName === 'link' && destination) {
        const safe = assetUrl(destination, source.url)
        if (safe) setAttr(node, 'href', safe)
      }
      if (sourceAttr && ['img', 'source', 'video', 'audio', 'track'].includes(tagName)) {
        const safe = assetUrl(sourceAttr, source.url)
        if (safe) setAttr(node, 'src', safe)
      }
      if (isTarget(node)) targets.push(node)
      clean(node)
    }
  }

  clean(document)
  if (!targets.length || !head) throw new ApiError(422, 'This page has no static content to preview.')

  identifyTargets(targets)
  prepareCaptchaPreview(document, source.url, captchaTargets)

  // The source origin resolves relative fonts, images, and styles. Fragment links above stay in the preview.
  const base = tree.createElement('base', html.NS.HTML, [{ name: 'href', value: source.url.href }])
  const viewport = tree.createElement('meta', html.NS.HTML, [
    { name: 'name', value: 'viewport' },
    { name: 'content', value: 'width=device-width, initial-scale=1' },
  ])
  const staticStyles = tree.createElement('style', html.NS.HTML, [])
  tree.insertText(staticStyles,
    '.owl-carousel:not(.owl-loaded) { display: flex; overflow-x: auto; gap: 1rem; } '
    + '.owl-carousel:not(.owl-loaded) > * { flex: 0 0 min(100%, 28rem); }')
  if (head.childNodes[0]) tree.insertBefore(head, base, head.childNodes[0])
  else tree.appendChild(head, base)
  tree.appendChild(head, viewport)
  tree.appendChild(head, staticStyles)

  return { name: (name || source.url.hostname).slice(0, 100), html: '<!doctype html>' + serialize(document).replace(/^<!DOCTYPE html>/i, '') }
}

async function addIconStylesheet(head: Element, source: DefaultTreeAdapterTypes.Document, sourceUrl: URL) {
  const css = await iconFontStylesheet(source, sourceUrl)
  if (!css) return
  // The opaque interactive iframe cannot send the review cookie on a stylesheet subrequest.
  const style = tree.createElement('style', html.NS.HTML, [])
  tree.insertText(style, css.replace(/<(?=\/style(?:[\t\n\f\r />]|$))/gi, '\\3c '))
  tree.appendChild(head, style)
}

export async function renderSnapshot(htmlText: string, sourceUrl: URL, previewId: string, sourceHtml?: string) {
  const original = sourceHtml === undefined ? undefined : parse(sourceHtml)
  const formOrigins = new Set<string>()
  if (original && sourceHtml && mayHaveSnapshotForm(sourceHtml) && hasForm(original, sourceUrl)) {
    // Existing imports stored their original markup. Restore vetted forms without renumbering review targets.
    htmlText = prepareSnapshot({ url: sourceUrl, html: sourceHtml }, '/previews/' + previewId + '/', formOrigins).html
  }
  const document = parse(htmlText)
  const captchaTargets = original && explicitCaptchaTargets(original, sourceUrl)
  const head = [...elements(document)].find((node) => node.tagName === 'head')
  // Read stylesheet sources before adding the preview's own styles.
  const iconStylesheet = head && addIconStylesheet(head, original ?? document, sourceUrl)
  prepareCaptchaPreview(document, sourceUrl, captchaTargets)
  await Promise.all([
    iconStylesheet,
    embedSvgSprites(document, sourceUrl, new URL('/previews/' + previewId + '/', origin)),
  ])
  return { markup: serialize(document), formOrigins: [...formOrigins] }
}

export async function prepareInteractive(source: { url: URL; html: string }, previewId: string, forms = false) {
  const document = parse(source.html)
  const targets: Element[] = []
  let head: Element | undefined
  let baseUrl = source.url.href

  function visit(parent: Parent, inSnapshot: boolean) {
    for (const node of [...parent.childNodes]) {
      if (!tree.isElementNode(node)) continue
      if (node.tagName === 'head') head = node
      if (node.tagName === 'base') {
        const href = attr(node, 'href')
        if (href && baseUrl === source.url.href) baseUrl = assetUrl(href, source.url) ?? baseUrl
        tree.detachNode(node)
        continue
      }
      if (forms && node.tagName === 'iframe' && !retainFormFrame(node, source.url)) {
        if (!replaceCaptchaFrame(node, source.url)) tree.detachNode(node)
        continue
      }
      const retained = inSnapshot && snapshotElement(node)
      if (retained && isTarget(node)) targets.push(node)
      visit(node, retained)
    }
  }

  visit(document, true)
  identifyTargets(targets)
  prepareCaptchaPreview(document, new URL(baseUrl))
  if (!head) throw new ApiError(422, 'Could not prepare the interactive page.')
  const base = tree.createElement('base', html.NS.HTML, [{ name: 'href', value: baseUrl }])
  const bridge = tree.createElement('script', html.NS.HTML, [
    { name: 'src', value: new URL('/review-bridge.js', origin).href },
    { name: 'data-review-origin', value: origin },
    { name: 'defer', value: '' },
  ])
  if (forms) {
    setAttr(bridge, 'data-review-wrapper', new URL('/previews/' + previewId + '/interactive/forms/', origin).href)
    const formStyles = tree.createElement('style', html.NS.HTML, [])
    tree.insertText(formStyles, 'iframe { pointer-events: none !important; }')
    tree.appendChild(head, formStyles)
  }
  if (head.childNodes[0]) tree.insertBefore(head, base, head.childNodes[0])
  else tree.appendChild(head, base)
  tree.appendChild(head, bridge)
  await Promise.all([
    addIconStylesheet(head, parse(source.html), source.url),
    embedSvgSprites(document, source.url, new URL('/previews/' + previewId + '/interactive/', origin)),
  ])
  return serialize(document)
}
