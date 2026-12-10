import { elementIdPattern } from '../../../shared/review.ts'
import type { Anchor, Mode, ReviewContext, Thread } from '../../../shared/review.ts'
import { contextualSelector, fingerprint, reviewContext } from './element-context.ts'

const overlayStyle = `
  :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;
    --review-green: #15803d; --review-dark-green: #14532d; --review-light-green: #dcfce7; }
  button { all: initial; box-sizing: border-box; position: absolute; transform: translate(-50%, -50%);
    width: 30px; height: 30px; border: 2px solid #fff; border-radius: 6px; box-shadow: 0 1px 3px #18181b40;
    font: 700 12px/26px Inter, system-ui, sans-serif; text-align: center; color: #fff; background: var(--review-green); }
  button { cursor: pointer; pointer-events: auto; }
  button[hidden] { display: none; }
  button:hover { background: #166534; }
  button[data-status="resolved"] { background: var(--review-light-green); color: var(--review-dark-green); }
  button[data-status="resolved"]:hover { background: #bbf7d0; }
  button[aria-pressed="true"] { outline: 2px solid var(--review-dark-green); outline-offset: 2px; z-index: 1; }
  button:focus-visible { outline: 3px solid #22c55e; outline-offset: 2px; z-index: 2; }
  @media (pointer: coarse) { button::before { content: ''; position: absolute; inset: -7px; } }
  .highlight { position: absolute; box-sizing: border-box; border: 2px solid var(--review-green); border-radius: 4px;
    background: #22c55e24; }
  .highlight[data-selected="true"] { z-index: 3; border-width: 3px; background: transparent;
    box-shadow: 0 0 0 1px #fff, inset 0 0 0 1px #fff, 0 0 0 max(100vw, 100vh) rgb(24 24 27 / 62%); }
  .draft-marker { z-index: 4; position: absolute; box-sizing: border-box; transform: translate(-50%, -50%);
    width: 18px; height: 18px; border: 2px solid #fff; border-radius: 50%;
    background: var(--review-green); box-shadow: 0 1px 4px #18181b66; }
`

export type OverlayPin = Pick<Thread, 'id' | 'number' | 'status' | 'anchor'> & { reference?: boolean }
export type OverlayState = {
  mode: Mode; threads: OverlayPin[]; selectedId?: string; draft: Anchor
  spotlight?: { id: string; point: PreviewPoint }
}
export type PreviewPoint = { x: number; y: number }
export type SelectionBounds = { left: number; right: number; top: number; bottom: number }
export type DraftPlacement = { point: PreviewPoint; targetBounds?: SelectionBounds }
export type DraftSelection = DraftPlacement & { anchor: Anchor; context?: ReviewContext }
const dynamicClass = /^[a-zA-Z][a-zA-Z0-9_-]{0,115}$/
const stateClasses = new Set(['active', 'open', 'scrolled', 'show', 'collapsed', 'visible', 'loaded', 'sticky', 'animated', 'hidden'])
const percent = (point: number, start: number, size: number) => Math.max(0, Math.min(100, (point - start) / size * 100))

function anchorPoint(anchor: NonNullable<Anchor>, rect: DOMRect) {
  return { x: rect.left + rect.width * anchor.x / 100, y: rect.top + rect.height * anchor.y / 100 }
}

function bounds(element?: Element) {
  if (!element || !element.isConnected || !element.getClientRects().length
    || element.closest('[hidden],[inert]')
    || element.ownerDocument.defaultView?.getComputedStyle(element).visibility !== 'visible') return
  const rect = element.getBoundingClientRect()
  if (rect.width > 0 && rect.height > 0) return rect
}

export function attachOverlay(doc: Document, events: {
  add: (selection: DraftSelection) => void
  select: (id: string) => void
  availability: (ids: Set<string>) => void
  placement: (id: string, placement: DraftPlacement) => void
}, sourceTargets?: ReadonlyMap<string, Element | null>) {
  const dynamicAnchors = sourceTargets !== undefined
  const win = doc.defaultView!
  const host = doc.createElement('div')
  host.setAttribute('data-margin-overlay', '')
  const shadow = host.attachShadow({ mode: 'open' })
  if (typeof win.CSSStyleSheet?.prototype.replaceSync === 'function') {
    const sheet = new win.CSSStyleSheet()
    sheet.replaceSync(overlayStyle)
    shadow.adoptedStyleSheets = [sheet]
  } else {
    const style = doc.createElement('style')
    style.textContent = overlayStyle
    shadow.append(style)
  }
  const highlight = doc.createElement('div')
  highlight.className = 'highlight'
  highlight.hidden = true
  const marker = doc.createElement('span')
  marker.className = 'draft-marker'
  marker.setAttribute('aria-hidden', 'true')
  marker.hidden = true
  shadow.append(highlight, marker)
  doc.documentElement.append(host)

  const cursor = doc.createElement('style')
  cursor.textContent = 'body, body * { cursor: crosshair !important; } iframe, object, embed { pointer-events: none !important; }'

  const pins = new Map<string, HTMLButtonElement>()
  const targets = new Map<string, Element | undefined>()
  let available = new Set<string>()
  let state: OverlayState = { mode: 'browse', threads: [], draft: null }
  let hovered: Element | undefined
  let frame = 0
  let trackedPins = false
  let lastPlacement = ''
  let targetsDirty = true
  let touch: { id: number; x: number; y: number } | undefined
  let suppressTouchClick = false

  const observer = new win.MutationObserver((records) => {
    if (!targetsDirty) {
      // Text and presentation changes can move pins but cannot change the ID indexes.
      targetsDirty = records.some((record) => record.type === 'attributes'
        || Array.from(record.addedNodes).some((node) => node.nodeType === win.Node.ELEMENT_NODE)
        || Array.from(record.removedNodes).some((node) => node.nodeType === win.Node.ELEMENT_NODE))
    }
    if (!host.isConnected) schedule()
  })
  observer.observe(doc.documentElement, {
    subtree: true, childList: true, attributes: true,
    attributeFilter: ['data-review-id', 'id'],
  })

  function targetMap() {
    if (!targetsDirty) return targets
    targets.clear()
    for (const element of doc.querySelectorAll('[data-review-id]')) {
      const id = element.getAttribute('data-review-id')!
      if (elementIdPattern.test(id)) {
        const original = sourceTargets?.get(id)
        // Page scripts may clone form fields or carousel items, including their review attributes.
        const preferred = original?.isConnected && original.getAttribute('data-review-id') === id ? original : undefined
        targets.set(id, preferred ?? (targets.has(id) ? undefined : element))
      }
    }
    if (dynamicAnchors) {
      const seen = new Set<string>()
      for (const element of doc.querySelectorAll('[id]')) {
        const id = 'live-id:' + element.id
        if (!elementIdPattern.test(id) || targets.has(id) && !seen.has(id)) continue
        targets.set(id, seen.has(id) ? undefined : element)
        seen.add(id)
      }
    }
    targetsDirty = false
    return targets
  }

  function resolveTarget(id: string, currentTargets: Map<string, Element | undefined>) {
    if (currentTargets.has(id) || !dynamicAnchors || !id.startsWith('live-class:')) return currentTargets.get(id)
    const className = id.slice('live-class:'.length)
    if (!dynamicClass.test(className) || stateClasses.has(className)) return
    const matches = doc.getElementsByClassName(className)
    if (matches.length === 1) return matches[0]
  }

  function resolveAnchor(anchor: Exclude<Anchor, null>, reference = false) {
    const direct = resolveTarget(anchor.elementId, targetMap())
    if (direct && (anchor.stable === true || (!reference && (!anchor.fingerprint || fingerprint(direct) === anchor.fingerprint)))) {
      return direct
    }
    if (!anchor.selector || !anchor.fingerprint) return
    const matches = doc.querySelectorAll(anchor.selector)
    if (matches.length === 1 && fingerprint(matches[0]) === anchor.fingerprint) return matches[0]
  }

  function targetAt(event: MouseEvent) {
    const element = event.composedPath().find((node): node is Element => node instanceof win.Element)
    const currentTargets = targetMap()
    for (let candidate = element; candidate; candidate = candidate.parentElement ?? undefined) {
      if (candidate.matches('iframe,object,embed')) return
      const explicit = candidate.getAttribute('data-review-id')
      if (explicit && currentTargets.get(explicit) === candidate) return { element: candidate, id: explicit }
      if (!dynamicAnchors) continue
      if (candidate.id) {
        const id = 'live-id:' + candidate.id
        if (currentTargets.get(id) === candidate) return { element: candidate, id }
      }
      for (const name of candidate.classList) {
        const id = 'live-class:' + name
        if (resolveTarget(id, currentTargets) === candidate) return { element: candidate, id }
      }
    }
    if (element && element !== doc.body && element !== doc.documentElement && contextualSelector(element)) {
      return { element, id: 'context:' + fingerprint(element) }
    }
  }

  function areaAt(x: number, y: number, width = win.innerWidth, height = win.innerHeight) {
    const radius = 22
    return { left: Math.max(0, x - radius), right: Math.min(width, x + radius),
      top: Math.max(0, y - radius), bottom: Math.min(height, y + radius) }
  }

  function placementAt(x: number, y: number, rect: SelectionBounds, width = win.innerWidth, height = win.innerHeight): DraftPlacement {
    return { point: { x: percent(x, 0, width), y: percent(y, 0, height) }, targetBounds: {
      left: percent(rect.left, 0, width), right: percent(rect.right, 0, width),
      top: percent(rect.top, 0, height), bottom: percent(rect.bottom, 0, height),
    } }
  }

  function onClick(event: MouseEvent) {
    if (state.mode !== 'comment' || event.composedPath().includes(host)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.type !== 'click' || (event.detail !== 0 && suppressTouchClick)) return
    const target = targetAt(event)
    const rect = bounds(target?.element)
    const x = event.detail === 0 ? (rect ? rect.left + rect.width / 2 : win.innerWidth / 2) : event.clientX
    const y = event.detail === 0 ? (rect ? rect.top + rect.height / 2 : win.innerHeight / 2) : event.clientY
    const anchor = target && rect
      ? {
        elementId: target.id, x: percent(x, rect.left, rect.width), y: percent(y, rect.top, rect.height),
        selector: contextualSelector(target.element), fingerprint: fingerprint(target.element),
        stable: !/^(?:snapshot-\d+(?:-page)*$|live-class:|context:)/.test(target.id),
      }
      : null
    hideHover()
    events.add({ anchor, ...placementAt(x, y, rect ?? areaAt(x, y)), context: reviewContext(win) })
  }

  function onPointerDown(event: PointerEvent) {
    suppressTouchClick = false
    touch = event.pointerType === 'touch' ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined
  }

  function onPointerMove(event: PointerEvent) {
    if (touch?.id === event.pointerId && Math.hypot(event.clientX - touch.x, event.clientY - touch.y) > 10) {
      suppressTouchClick = true
    }
  }

  function onPointerCancel(event: PointerEvent) {
    if (touch?.id === event.pointerId) suppressTouchClick = true
    touch = undefined
  }

  function onMouseMove(event: MouseEvent) {
    const target = state.mode === 'comment' && !event.composedPath().includes(host) ? targetAt(event)?.element : undefined
    if (target !== hovered) {
      hovered = target
      schedule()
    }
  }

  function hideHover() {
    if (hovered) {
      hovered = undefined
      schedule()
    }
  }

  function position(pin: HTMLElement, anchor: Anchor, rect?: DOMRect) {
    if (pin.hidden === Boolean(rect)) pin.hidden = !rect
    if (anchor && rect) {
      const { x, y } = anchorPoint(anchor, rect)
      const left = x + 'px'
      const top = y + 'px'
      if (pin.style.left !== left) pin.style.left = left
      if (pin.style.top !== top) pin.style.top = top
      return true
    }
    return false
  }

  function renderHighlight(rect: DOMRect | undefined, width: number, height: number) {
    const { draft, spotlight } = state
    const selected = Boolean(draft || spotlight)
    const point = draft && rect ? anchorPoint(draft, rect)
      : !draft && spotlight ? { x: width * spotlight.point.x / 100, y: height * spotlight.point.y / 100 } : undefined
    const box = rect ?? (point && areaAt(point.x, point.y, width, height))
    const visible = Boolean(box && box.right > 0 && box.bottom > 0 && box.left < width && box.top < height)
    if (highlight.hidden === visible) highlight.hidden = !visible
    if (highlight.dataset.selected !== String(selected)) highlight.dataset.selected = String(selected)
    if (box && visible) {
      const style = `left:${box.left}px;top:${box.top}px;width:${box.right - box.left}px;height:${box.bottom - box.top}px`
      if (highlight.getAttribute('style') !== style) highlight.setAttribute('style', style)
    }

    const showMarker = Boolean(visible && point && point.x >= 0 && point.x <= width && point.y >= 0 && point.y <= height)
    if (marker.hidden === showMarker) marker.hidden = !showMarker
    if (point && showMarker) {
      const style = `left:${point.x}px;top:${point.y}px`
      if (marker.getAttribute('style') !== style) marker.setAttribute('style', style)
    }
    if (spotlight && point && box && visible) {
      const key = `${spotlight.id}:${width}:${height}:${point.x}:${point.y}:${box.left}:${box.top}:${box.right}:${box.bottom}`
      if (key !== lastPlacement) {
        lastPlacement = key
        events.placement(spotlight.id, placementAt(point.x, point.y, box, width, height))
      }
    }
  }

  function render() {
    frame = 0
    if (!host.isConnected) doc.documentElement.append(host)
    // Read page layout once per target before writing pin and highlight positions.
    const measured = new Map<Element, DOMRect | undefined>()
    function measure(element?: Element) {
      if (!element) return
      if (!measured.has(element)) measured.set(element, bounds(element))
      return measured.get(element)
    }
    const pinRects = state.threads.map(({ anchor, reference }) => anchor ? measure(resolveAnchor(anchor, reference)) : undefined)
    const highlightRect = measure(state.draft ? resolveAnchor(state.draft) : state.spotlight ? undefined : hovered)
    const hasHighlight = Boolean(highlightRect || (!state.draft && state.spotlight))
    const width = hasHighlight ? win.innerWidth : 0
    const height = hasHighlight ? win.innerHeight : 0
    const located = new Set<string>()
    state.threads.forEach(({ id, anchor }, index) => {
      if (position(pins.get(id)!, anchor, pinRects[index])) located.add(id)
    })
    if (located.size !== available.size || [...located].some((id) => !available.has(id))) {
      available = located
      events.availability(located)
    }
    renderHighlight(highlightRect, width, height)
    if (trackedPins || hovered) schedule()
  }

  function schedule() {
    if (!frame) frame = win.requestAnimationFrame(render)
  }
  win.addEventListener('click', onClick, true)
  win.addEventListener('auxclick', onClick, true)
  win.addEventListener('mousemove', onMouseMove, true)
  win.addEventListener('pointerdown', onPointerDown, true)
  win.addEventListener('pointermove', onPointerMove, true)
  win.addEventListener('pointercancel', onPointerCancel, true)
  doc.documentElement.addEventListener('mouseleave', hideHover)

  return {
    update(next: OverlayState) {
      if (next.mode !== state.mode) {
        if (next.mode === 'comment') doc.documentElement.append(cursor)
        else { cursor.remove(); hideHover() }
      }
      state = next
      trackedPins = Boolean(next.draft || next.spotlight) || next.threads.some(({ anchor }) => anchor !== null)
      const stale = new Set(pins.keys())
      for (const thread of next.threads) {
        stale.delete(thread.id)
        let pin = pins.get(thread.id)
        if (!pin) {
          pin = doc.createElement('button')
          pin.type = 'button'
          pin.hidden = true
          pin.dataset.commentId = thread.id
          pin.addEventListener('click', (event) => {
            event.stopPropagation()
            events.select(thread.id)
          })
          pins.set(thread.id, pin)
          shadow.append(pin)
        }
        const label = String(thread.number)
        if (pin.textContent !== label) pin.textContent = label
        if (pin.dataset.status !== thread.status) pin.dataset.status = thread.status
        pin.setAttribute('aria-label', 'Open comment ' + thread.number)
        pin.setAttribute('aria-pressed', String(next.selectedId === thread.id))
      }
      for (const id of stale) {
        pins.get(id)?.remove()
        pins.delete(id)
      }
      schedule()
    },
    locate(anchor: Anchor, context?: Pick<ReviewContext, 'scrollX' | 'scrollY'>, reference?: boolean) {
      const target = anchor && resolveAnchor(anchor, reference)
      if (!anchor || !target || !bounds(target)) {
        if (context) win.scrollTo(context.scrollX, context.scrollY)
        return false
      }
      target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      // The pin can fall outside the viewport even when a large target is centered.
      const { x, y } = anchorPoint(anchor, target.getBoundingClientRect())
      const left = x < 15 || x > win.innerWidth - 15 ? x - win.innerWidth / 2 : 0
      const top = y < 15 || y > win.innerHeight - 15 ? y - win.innerHeight / 2 : 0
      if (left || top) win.scrollBy({ left, top, behavior: 'instant' })
      return true
    },
    dispose() {
      win.cancelAnimationFrame(frame)
      observer.disconnect()
      win.removeEventListener('click', onClick, true)
      win.removeEventListener('auxclick', onClick, true)
      win.removeEventListener('mousemove', onMouseMove, true)
      win.removeEventListener('pointerdown', onPointerDown, true)
      win.removeEventListener('pointermove', onPointerMove, true)
      win.removeEventListener('pointercancel', onPointerCancel, true)
      doc.documentElement.removeEventListener('mouseleave', hideHover)
      cursor.remove()
      host.remove()
    },
  }
}
