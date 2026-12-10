import { elementIdPattern } from './review.ts'
import type { Anchor, ReviewContext } from './review.ts'

export type ViewportDimensions = { width: number; height: number }
export const phoneViewportMaxWidth = 640
export const phoneViewportQuery = `(max-width: ${phoneViewportMaxWidth}px), (orientation: landscape) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse)`
export const viewportPresets = {
  Desktop: { width: 1440, height: 900 },
  Mobile: { width: 390, height: 844 },
}
export type ViewportPreset = keyof typeof viewportPresets

const selectorPattern = /^[a-z][a-z0-9-]{0,31}(?:[#.][A-Za-z_][A-Za-z0-9_-]{0,95}){1,3}$/
const fingerprintPattern = /^[a-f0-9]{8}$/
const browsers = ['Chromium', 'Firefox', 'Safari', 'Edge']
const operatingSystems = ['Android', 'iOS', 'Windows', 'macOS', 'Linux', 'ChromeOS']
const language = /^[a-z]{2,3}(?:-[A-Z]{2})?$/

export function safePreviewParameters(search: URLSearchParams): ReviewContext['query'] {
  const [lang, alternateLang] = search.getAll('lang')
  const [theme, alternateTheme] = search.getAll('theme')
  const [dir, alternateDir] = search.getAll('dir')
  const query: NonNullable<ReviewContext['query']> = {}
  if (lang && language.test(lang) && alternateLang === undefined) query.lang = lang
  if ((theme === 'light' || theme === 'dark' || theme === 'system') && alternateTheme === undefined) query.theme = theme
  if ((dir === 'ltr' || dir === 'rtl') && alternateDir === undefined) query.dir = dir
  return Object.keys(query).length > 0 ? query : undefined
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isPoint(value: unknown): value is { x: number; y: number } {
  return record(value) && inRange(value.x, 0, 100) && inRange(value.y, 0, 100)
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max
}

export function isReviewAnchor(value: unknown): value is Anchor {
  return value === null || (record(value) && inRange(value.x, 0, 100) && inRange(value.y, 0, 100)
    && typeof value.elementId === 'string' && elementIdPattern.test(value.elementId)
    && (value.selector === undefined || (typeof value.selector === 'string' && selectorPattern.test(value.selector)))
    && (value.fingerprint === undefined || (typeof value.fingerprint === 'string' && fingerprintPattern.test(value.fingerprint)))
    && (value.stable === undefined || typeof value.stable === 'boolean'))
}

export function isViewport(value: unknown): value is { width: number; height: number } {
  return record(value) && inRange(value.width, 1, 16384) && Number.isInteger(value.width)
    && inRange(value.height, 1, 16384) && Number.isInteger(value.height)
}

export function isReviewContext(value: unknown): value is ReviewContext {
  return record(value) && inRange(value.scrollX, -1000000, 1000000) && inRange(value.scrollY, -1000000, 1000000)
    && (value.fragment === undefined || (typeof value.fragment === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value.fragment)))
    && (value.query === undefined || (record(value.query) && Object.entries(value.query).every(([key, entry]) =>
      (key === 'lang' && typeof entry === 'string' && language.test(entry))
      || (key === 'theme' && (entry === 'light' || entry === 'dark' || entry === 'system'))
      || (key === 'dir' && (entry === 'ltr' || entry === 'rtl')))))
    && (value.browser === undefined || (typeof value.browser === 'string' && browsers.includes(value.browser)))
    && (value.os === undefined || (typeof value.os === 'string' && operatingSystems.includes(value.os))) && isViewport(value)
}

export function viewportForWidth(width: number): ViewportPreset {
  return width <= phoneViewportMaxWidth ? 'Mobile' : 'Desktop'
}

export function matchesViewport(context: Pick<ReviewContext, 'width' | 'height'>, viewport: typeof context) {
  const device = viewportForWidth(context.width)
  return device === viewportForWidth(viewport.width)
    && (device === 'Desktop' || (context.width >= context.height) === (viewport.width >= viewport.height))
}
