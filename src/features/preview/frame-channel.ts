import type { Anchor, ReviewContext } from '../../../shared/review.ts'
import { isPoint, isReviewAnchor, isReviewContext, record } from '../../../shared/review-context.ts'
import type { DraftPlacement, DraftSelection, OverlayPin, OverlayState, SelectionBounds } from './overlay.ts'

const protocol = 'rmc-design-feedback-v1'
const pinIdPattern = /^[a-zA-Z0-9-]{1,64}$/

export function isSelectionBounds(value: unknown): value is SelectionBounds {
  if (!record(value)) return false
  const { left, right, top, bottom } = value
  return typeof left === 'number' && typeof right === 'number' && typeof top === 'number' && typeof bottom === 'number'
    && left >= 0 && right <= 100 && left <= right && top >= 0 && bottom <= 100 && top <= bottom
}

function isPin(value: unknown): value is OverlayPin {
  return record(value) && typeof value.id === 'string' && pinIdPattern.test(value.id)
    && typeof value.number === 'number' && Number.isSafeInteger(value.number) && value.number > 0
    && (value.status === 'open' || value.status === 'resolved') && isReviewAnchor(value.anchor)
    && (value.reference === undefined || typeof value.reference === 'boolean')
}

export function isOverlayState(value: unknown): value is OverlayState {
  return record(value) && (value.mode === 'browse' || value.mode === 'comment')
    && isReviewAnchor(value.draft) && (value.selectedId === undefined || (typeof value.selectedId === 'string' && pinIdPattern.test(value.selectedId)))
    && (value.spotlight === undefined || (record(value.spotlight) && typeof value.spotlight.id === 'string'
      && pinIdPattern.test(value.spotlight.id) && isPoint(value.spotlight.point)))
    && Array.isArray(value.threads) && value.threads.every(isPin)
}

export function connectToWorkspace(parentOrigin: string, port: MessagePort, wrapper?: string) {
  const workspace = wrapper ? window.parent.parent : window.parent
  workspace.postMessage({ protocol, type: 'connect', page: wrapper ?? window.location.href, early: true }, parentOrigin, [port])
}

function matchesPage(page: string, target: URL) {
  try {
    const actual = new URL(page)
    return actual.origin === target.origin && actual.pathname === target.pathname && actual.search === target.search
  } catch {
    return false
  }
}

export function listenForPreview(frame: HTMLIFrameElement | (() => Window | null), target: URL, events: {
  ready: (connected: boolean) => void
  add: (selection: DraftSelection) => void
  select: (id: string) => void
  availability: (ids: Set<string>) => void
  placement: (id: string, placement: DraftPlacement) => void
}) {
  let port: MessagePort | undefined
  let early = false
  let state: OverlayState = { mode: 'browse', threads: [], draft: null }

  function reset() {
    port?.close()
    port = undefined
    early = false
    events.ready(false)
    events.availability(new Set())
  }

  function accept(event: MessageEvent<unknown>) {
    const data = event.data
    const source = typeof frame === 'function' ? frame() : frame.contentWindow
    // The sandbox gives the preview an opaque origin. Verify its window and declared page before binding the port.
    if (!source || event.source !== source || event.origin !== 'null'
      || event.ports.length !== 1 || !record(data) || data.protocol !== protocol || data.type !== 'connect'
      || typeof data.page !== 'string' || !matchesPage(data.page, target)) return

    port?.close()
    const connection = event.ports[0]
    port = connection
    early = data.early === true
    connection.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (port !== connection || !record(data)) return
      if (data.type === 'disconnect') {
        reset()
      } else if (data.type === 'add' && state.mode === 'comment' && isReviewAnchor(data.anchor)) {
        // Older live bridges omit the click position.
        const point = data.point === undefined ? { x: 50, y: 50 } : data.point
        if (isPoint(point) && (data.context === undefined || isReviewContext(data.context))
          && (data.targetBounds === undefined || isSelectionBounds(data.targetBounds))) {
          events.add({ anchor: data.anchor, point, context: data.context, targetBounds: data.targetBounds })
        }
      } else if (data.type === 'select' && typeof data.id === 'string' && state.threads.some(({ id }) => id === data.id)) {
        events.select(data.id)
      } else if (data.type === 'placement' && typeof data.id === 'string' && data.id === state.spotlight?.id
        && isPoint(data.point) && isSelectionBounds(data.targetBounds)) {
        events.placement(data.id, { point: data.point, targetBounds: data.targetBounds })
      } else if (data.type === 'availability' && Array.isArray(data.ids)) {
        const requested = new Set(data.ids)
        events.availability(new Set(state.threads.filter(({ id }) => requested.has(id)).map(({ id }) => id)))
      }
    }
    connection.postMessage({ type: 'state', state })
    events.ready(true)
  }

  window.addEventListener('message', accept)
  return {
    update(next: OverlayState) {
      state = {
        ...next,
        threads: next.threads.map(({ id, number, status, anchor, reference }) => ({ id, number, status, anchor, reference })),
      }
      port?.postMessage({ type: 'state', state })
    },
    locate(anchor: Anchor, context?: Pick<ReviewContext, 'scrollX' | 'scrollY'>, reference?: boolean) {
      port?.postMessage({ type: 'locate', anchor, scrollX: context?.scrollX, scrollY: context?.scrollY, reference })
    },
    frameLoaded() {
      // A current bridge may already be connected. Older bridges connect after load.
      if (!early) reset()
    },
    dispose() {
      window.removeEventListener('message', accept)
      port?.close()
    },
  }
}
