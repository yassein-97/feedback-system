import type { AtRule, ChildNode } from 'postcss'
import safeParse from 'postcss-safe-parser'
import valueParser from 'postcss-value-parser'
import { defaultTreeAdapter as tree } from 'parse5'
import type { DefaultTreeAdapterTypes } from 'parse5'
import { fontPreviewUrl, loadPublishedAsset, publishedAsset } from './preview-assets.ts'
import { attribute, elements } from './preview-html.ts'
import type { HtmlElement } from './preview-html.ts'

export function isStylesheetLink(element: HtmlElement) {
  return element.tagName === 'link' && Boolean(attribute(element, 'rel')?.toLowerCase().split(/\s+/).includes('stylesheet'))
}

function rewriteFont(rule: AtRule, base: URL, pageOrigin: string) {
  const copy = rule.clone()
  let bridged = false
  copy.walkDecls('src', (declaration) => {
    const value = valueParser(declaration.value)
    value.walk((part) => {
      if (part.type !== 'function' || part.value.toLowerCase() !== 'url') return
      const entry = part.nodes[0]
      if (!entry || (entry.type !== 'string' && entry.type !== 'word')) return false
      try {
        const resolved = new URL(entry.value, base)
        const asset = publishedAsset(resolved.href, undefined, pageOrigin)
        const link = asset && asset.origin !== 'https://fonts.gstatic.com' && fontPreviewUrl(asset)
        if (link) bridged = true
        part.nodes = valueParser(JSON.stringify(link || resolved.href)).nodes
      } catch { /* Preserve the publisher's fallback sources. */ }
      return false
    })
    declaration.value = value.toString()
  })
  return bridged ? copy.toString() : ''
}

function mediaWrap(css: string, media?: string) {
  return css && media && media !== 'all' ? '@media ' + media + '{' + css + '}' : css
}

export async function iconFontStylesheet(document: DefaultTreeAdapterTypes.Document, pageUrl: URL) {
  const links: HtmlElement[] = []
  let baseHref: string | undefined
  for (const node of elements(document)) {
    if (node.tagName === 'style' || isStylesheetLink(node)) links.push(node)
    if (!baseHref && node.tagName === 'base') baseHref = attribute(node, 'href')
  }
  let base = pageUrl
  if (baseHref) {
    try { base = new URL(baseHref, pageUrl) } catch { /* Use the document URL. */ }
  }
  const visited = new Set<string>()
  const pageOrigin = pageUrl.origin

  async function stylesheet(url: URL, parents: string[]): Promise<string> {
    if (parents.includes(url.href) || parents.length >= 4 || (!visited.has(url.href) && visited.size >= 24)) return ''
    visited.add(url.href)
    const bytes = await loadPublishedAsset(url, 'css', pageOrigin)
    return bytes ? extract(bytes.toString('utf8'), url, [...parents, url.href]) : ''
  }

  async function extract(css: string, sheet: URL, parents: string[]) {
    if (!/@(?:font-face|import)/i.test(css)) return ''
    // A malformed declaration elsewhere in a published stylesheet can still leave its font faces usable.
    const root = safeParse(css)
    if (root.type !== 'root') return ''

    async function collect(nodes: ChildNode[]) {
      const atRules = nodes.filter((node): node is AtRule => node.type === 'atrule')
      return (await Promise.all(atRules.map(visit))).filter(Boolean).join('\n')
    }

    async function visit(node: AtRule): Promise<string> {
      const name = node.name.toLowerCase()
      if (name === 'font-face') return rewriteFont(node, sheet, pageOrigin)
      if (name === 'import') {
        const parts = valueParser(node.params).nodes
        const first = parts.findIndex((part) => part.type !== 'space' && part.type !== 'comment')
        const reference = parts[first]
        if (!reference) return ''
        const value = reference.type === 'function' && reference.value.toLowerCase() === 'url'
          ? reference.nodes.find((part) => part.type === 'string' || part.type === 'word')?.value
          : reference.type === 'string' ? reference.value : undefined
        const url = value && publishedAsset(value, sheet, pageOrigin)
        if (!url) return ''
        const modifiers = parts.slice(first + 1)
        const trimModifiers = () => {
          while (modifiers[0]?.type === 'space' || modifiers[0]?.type === 'comment') modifiers.shift()
        }
        trimModifiers()
        const imported = await stylesheet(url, parents)
        if (!imported) return ''
        const layer = modifiers[0]
        if (layer?.value === 'layer') modifiers.shift()
        trimModifiers()
        const supports = modifiers[0]?.type === 'function' && modifiers[0].value === 'supports' ? modifiers.shift() : undefined
        let rules = mediaWrap(imported, valueParser.stringify(modifiers).trim())
        if (supports?.type === 'function') rules = '@supports (' + valueParser.stringify(supports.nodes) + '){' + rules + '}'
        if (layer?.value === 'layer') rules = '@layer ' + (layer.type === 'function' ? valueParser.stringify(layer.nodes) : '') + '{' + rules + '}'
        return rules
      }
      if (!node.nodes?.length || !['media', 'supports', 'layer', 'container'].includes(name)) return ''
      const rules = await collect(node.nodes)
      return rules ? '@' + node.name + ' ' + node.params + '{' + rules + '}' : ''
    }
    return collect(root.nodes)
  }

  const rules = await Promise.all(links.map(async (element) => {
    const media = attribute(element, 'media')
    if (isStylesheetLink(element)) {
      const href = attribute(element, 'href')
      const url = href && publishedAsset(href, base, pageOrigin)
      return url ? mediaWrap(await stylesheet(url, []), media) : ''
    }
    if (element.tagName === 'style') {
      const css = element.childNodes.filter(tree.isTextNode).map((node) => node.value).join('')
      return mediaWrap(await extract(css, base, []), media)
    }
    return ''
  }))
  return rules.filter(Boolean).join('\n')
}
