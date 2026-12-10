import { createHash } from 'node:crypto'
import { defaultTreeAdapter as tree, html, parseFragment } from 'parse5'
import type { DefaultTreeAdapterTypes } from 'parse5'
import { loadPublishedAsset, publishedAsset } from './preview-assets.ts'
import { attribute, elements } from './preview-html.ts'
import type { HtmlElement } from './preview-html.ts'

const drawingTags = new Set((
  'svg g defs symbol use path rect circle ellipse line polyline polygon title desc text tspan textPath '
  + 'clipPath mask pattern marker linearGradient radialGradient stop filter feBlend feColorMatrix feComponentTransfer '
  + 'feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood '
  + 'feFuncA feFuncB feFuncG feFuncR feGaussianBlur feMerge feMergeNode feMorphology feOffset fePointLight '
  + 'feSpecularLighting feSpotLight feTile feTurbulence'
).split(' '))
const drawingAttributes = new Set((
  'id class style title role hidden focusable href xmlns viewBox preserveAspectRatio version x x1 x2 y y1 y2 '
  + 'cx cy r rx ry fx fy fr width height d points pathLength transform transform-origin fill fill-rule fill-opacity '
  + 'stroke stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset stroke-opacity '
  + 'clip-path clip-rule clipPathUnits mask maskUnits maskContentUnits opacity color paint-order vector-effect '
  + 'text-anchor dominant-baseline alignment-baseline font-family font-size font-style font-weight letter-spacing '
  + 'dx dy rotate textLength lengthAdjust startOffset gradientUnits gradientTransform spreadMethod offset stop-color '
  + 'stop-opacity patternUnits patternContentUnits patternTransform marker-start marker-mid marker-end markerUnits '
  + 'markerWidth markerHeight orient refX refY filter filterUnits primitiveUnits in in2 result mode values type '
  + 'operator k1 k2 k3 k4 kernelMatrix kernelUnitLength order divisor bias targetX targetY edgeMode preserveAlpha '
  + 'stdDeviation scale xChannelSelector yChannelSelector radius flood-color flood-opacity lighting-color '
  + 'surfaceScale diffuseConstant specularConstant specularExponent limitingConeAngle azimuth elevation pointsAtX '
  + 'pointsAtY pointsAtZ slope intercept amplitude exponent tableValues baseFrequency numOctaves seed stitchTiles'
).split(' '))

export function sanitizeSnapshotSvg(svg: HtmlElement) {
  svg.attrs = svg.attrs.filter(({ name }) => drawingAttributes.has(name) || name.startsWith('aria-'))
  for (const child of [...svg.childNodes]) {
    if (tree.isTextNode(child)) continue
    if (tree.isElementNode(child) && child.namespaceURI === html.NS.SVG && drawingTags.has(child.tagName)) {
      sanitizeSnapshotSvg(child)
    } else {
      tree.detachNode(child)
    }
  }
}

function documentAddress(page: URL) {
  return page.origin + page.pathname + page.search
}

function localSvgAddress(page: URL, id: string) {
  const address = new URL(page)
  address.hash = id
  return address.href
}

function rewriteFragments(value: string, resolve: (id: string) => string | undefined) {
  return value.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/gi, (match, _quote, id: string) => {
    const address = resolve(id)
    return address ? 'url("' + address + '")' : match
  })
}

async function loadSprite(url: URL, page: URL, sourceOrigin: string) {
  const source = await loadPublishedAsset(url, 'svg', sourceOrigin)
  if (!source) return
  const fragment = parseFragment(source.toString('utf8'))
  const svg = [...elements(fragment)].find((element) => element.tagName === 'svg' && element.namespaceURI === html.NS.SVG)
  if (!svg) return
  sanitizeSnapshotSvg(svg)

  const prefix = 'rmc-sprite-' + createHash('sha256').update(url.href).digest('hex').slice(0, 16) + '-'
  const nodes = [svg, ...elements(svg)]
  const ids = new Map<string, string>()
  for (const node of nodes) {
    const id = node.attrs.find((entry) => entry.name === 'id')
    if (!id) continue
    const original = id.value
    const renamed = prefix + (ids.size + 1)
    if (ids.has(original)) node.attrs = node.attrs.filter((entry) => entry !== id)
    else { ids.set(original, renamed); id.value = renamed }
  }

  for (const node of nodes) {
    for (const attr of [...node.attrs]) {
      if (attr.name === 'href') {
        const id = attr.value.startsWith('#') ? ids.get(attr.value.slice(1)) : undefined
        if (id) attr.value = localSvgAddress(page, id)
        else node.attrs = node.attrs.filter((entry) => entry !== attr)
        continue
      }
      attr.value = rewriteFragments(attr.value, (id) => {
        const renamed = ids.get(id)
        return renamed ? localSvgAddress(page, renamed) : undefined
      })
    }
  }

  svg.attrs = svg.attrs.filter(({ name }) => !['style', 'width', 'height', 'aria-hidden', 'focusable'].includes(name))
  svg.attrs.push(
    { name: 'style', value: 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none' },
    { name: 'width', value: '0' }, { name: 'height', value: '0' },
    { name: 'aria-hidden', value: 'true' }, { name: 'focusable', value: 'false' },
  )
  return { svg, ids, used: new Set<string>() }
}

function pruneSymbols(svg: HtmlElement, used: Set<string>) {
  const symbols = new Map<string, HtmlElement>()
  for (const node of svg.childNodes) {
    if (!tree.isElementNode(node) || node.tagName !== 'symbol') continue
    const id = attribute(node, 'id')
    if (id) symbols.set(id, node)
  }

  function retainReferences(root: HtmlElement) {
    for (const node of [root, ...elements(root)]) {
      for (const attr of node.attrs) {
        for (const match of attr.value.matchAll(/#(rmc-sprite-[a-f0-9]{16}-\d+)/g)) {
          if (symbols.has(match[1])) used.add(match[1])
        }
      }
    }
  }

  for (const node of svg.childNodes) {
    if (tree.isElementNode(node) && node.tagName !== 'symbol') retainReferences(node)
  }
  for (const id of used) {
    const symbol = symbols.get(id)
    if (symbol) retainReferences(symbol)
  }
  for (const [id, symbol] of symbols) {
    if (!used.has(id)) tree.detachNode(symbol)
  }
}

export async function embedSvgSprites(document: DefaultTreeAdapterTypes.Document, source: URL, page: URL) {
  const nodes = [...elements(document)]
  const body = nodes.find((node) => node.tagName === 'body')
  if (!body) return
  const svgNodes = nodes.filter((node) => node.namespaceURI === html.NS.SVG)
  const localIds = new Set(nodes.map((node) => attribute(node, 'id')).filter(Boolean))
  const baseHref = nodes.find((node) => node.tagName === 'base')?.attrs.find(({ name }) => name === 'href')
  let base = source
  if (baseHref) {
    try { base = new URL(baseHref.value, source) } catch { /* Use the original document address. */ }
  }

  const sprites = new Map<string, Promise<Awaited<ReturnType<typeof loadSprite>>>>()
  await Promise.all(svgNodes.map(async (node) => {
    for (const attr of node.attrs) {
      if (attr.name !== 'href') attr.value = rewriteFragments(attr.value, (id) => localSvgAddress(page, id))
    }
    // SVG uses the unprefixed href when the publisher includes both href and xlink:href.
    const href = node.attrs.find((entry) => entry.name === 'href' && !entry.prefix)
      ?? node.attrs.find((entry) => entry.name === 'href')
    if (!href?.value) return
    let target: URL
    let id: string
    try {
      target = new URL(href.value, base)
      id = decodeURIComponent(target.hash.slice(1))
    } catch { return }
    if (!id) return
    if (documentAddress(target) === documentAddress(source) || (href.value.startsWith('#') && localIds.has(id))) {
      href.value = localSvgAddress(page, id)
      return
    }
    if (node.tagName !== 'use') return
    target.hash = ''
    if (!publishedAsset(target.href, undefined, source.origin)) return
    let sprite = sprites.get(target.href)
    if (!sprite) {
      if (sprites.size >= 12) return
      sprite = loadSprite(target, page, source.origin)
      sprites.set(target.href, sprite)
    }
    const resolved = await sprite
    const name = resolved?.ids.get(id)
    if (resolved && name) {
      resolved.used.add(name)
      href.value = localSvgAddress(page, name)
    }
  }))
  for (const sprite of await Promise.all(sprites.values())) {
    if (sprite?.used.size) {
      pruneSymbols(sprite.svg, sprite.used)
      tree.detachNode(sprite.svg)
      tree.appendChild(body, sprite.svg)
    }
  }
}
