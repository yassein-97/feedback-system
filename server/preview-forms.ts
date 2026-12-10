import { html } from 'parse5'
import { formFrameOrigins } from './config.ts'
import { attribute } from './preview-html.ts'
import type { HtmlElement } from './preview-html.ts'
import { publicHttpsUrl } from './public-preview-fetch.ts'

const frameAttributes = new Set(['id', 'class', 'style', 'title', 'width', 'height', 'loading', 'frameborder', 'scrolling'])

export function formFrameUrl(element: HtmlElement, source: URL) {
  if (element.tagName !== 'iframe' || element.namespaceURI !== html.NS.HTML || attribute(element, 'srcdoc') !== undefined) return
  const src = attribute(element, 'src')?.trim()
  const address = !src || src.toLowerCase() === 'about:blank' ? attribute(element, 'data-src')?.trim() : src
  const url = address && publicHttpsUrl(address, source)
  if (!url || !formFrameOrigins.has(url.origin)) return
  if (url.origin === 'https://customer.moovs.app' && !/^\/[\w-]+\/iframe\/?$/i.test(url.pathname)) return
  return url
}

export function retainFormFrame(element: HtmlElement, source: URL) {
  const url = formFrameUrl(element, source)
  if (!url) return
  element.attrs = element.attrs.filter(({ name }) => frameAttributes.has(name) || name.startsWith('aria-'))
  element.attrs.push(
    { name: 'src', value: url.href },
    { name: 'data-review-form-frame', value: '' },
    { name: 'sandbox', value: 'allow-scripts allow-same-origin' },
    { name: 'referrerpolicy', value: 'no-referrer' },
    { name: 'allow', value: "camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'" },
    { name: 'tabindex', value: '-1' },
    { name: 'inert', value: '' },
  )
  if (!attribute(element, 'title')?.trim()) {
    element.attrs = element.attrs.filter(({ name }) => name !== 'title')
    element.attrs.push({ name: 'title', value: 'Embedded form' })
  }
  return url.origin
}
