import type { ReviewContext } from '../../../shared/review.ts'
import { safePreviewParameters } from '../../../shared/review-context.ts'

const cssIdentifier = /^[A-Za-z_][A-Za-z0-9_-]{0,95}$/
const tagName = /^[a-z][a-z0-9-]{0,31}$/
const dynamicStates = /^(?:active|open|scrolled|show|collapsed|visible|loaded|sticky|animated|hidden|is-.*|has-.*)$/i

export function contextualSelector(element: Element) {
  const tag = element.localName
  if (!tagName.test(tag)) return
  if (cssIdentifier.test(element.id)) return tag + '#' + element.id
  const classes = Array.from(element.classList).filter((name) => cssIdentifier.test(name) && !dynamicStates.test(name)).sort().slice(0, 2)
  if (classes.length) {
    const selector = tag + '.' + classes.join('.')
    const matches = element.ownerDocument.querySelectorAll(selector)
    if (matches.length === 1 && matches[0] === element) return selector
  }
}

export function fingerprint(element: Element) {
  const semantics = []
  let current: Element | null = element
  for (let level = 0; current && level < 4; level += 1, current = current.parentElement) {
    semantics.push(current.localName, current.getAttribute('role') ?? '', current.getAttribute('type') ?? '')
  }
  let hash = 2166136261
  for (const char of semantics.join('|')) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function reviewContext(win: Window): ReviewContext {
  const agent = win.navigator.userAgent
  const browser = /Edg(?:e|A|iOS)?\//.test(agent) ? 'Edge' : /Firefox\/|FxiOS\//.test(agent) ? 'Firefox'
    : /Chrome\/|CriOS\/|Chromium\//.test(agent) ? 'Chromium' : /Safari\//.test(agent) ? 'Safari' : undefined
  const os = /Android/.test(agent) ? 'Android' : /iPhone|iPad|iPod/.test(agent) ? 'iOS'
    : /Windows/.test(agent) ? 'Windows' : /Macintosh/.test(agent) ? (win.navigator.maxTouchPoints > 1 ? 'iOS' : 'macOS')
      : /CrOS/.test(agent) ? 'ChromeOS' : /Linux/.test(agent) ? 'Linux' : undefined
  const fragment = win.location.hash.slice(1)
  const safeFragment = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(fragment) && win.document.getElementById(fragment) ? fragment : undefined
  return {
    width: win.innerWidth, height: win.innerHeight, scrollX: Math.max(-1000000, Math.min(1000000, Math.round(win.scrollX))),
    scrollY: Math.max(-1000000, Math.min(1000000, Math.round(win.scrollY))), browser, os, fragment: safeFragment,
    query: safePreviewParameters(new URLSearchParams(win.location.search)),
  }
}
