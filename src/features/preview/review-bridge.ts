import { attachOverlay } from './overlay.ts'
import { connectToWorkspace, isOverlayState } from './frame-channel.ts'
import { isReviewAnchor, record } from '../../../shared/review-context.ts'

function watchFormFrames() {
  // Publisher widgets may append an iframe after the source markup has loaded.
  const lockFrames = () => {
    for (const frame of document.querySelectorAll<HTMLIFrameElement>('iframe:not([inert][tabindex="-1"])')) {
      frame.inert = true
      frame.tabIndex = -1
    }
  }
  lockFrames()
  const observer = new MutationObserver(lockFrames)
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['inert', 'tabindex'] })
  return observer
}

function startBridge(parentOrigin: string, sourceTargets: ReadonlyMap<string, Element | null>, wrapper?: string) {
  let port: MessagePort | undefined
  let overlay: ReturnType<typeof attachOverlay> | undefined
  let attempts = 0
  let retry: number | undefined
  const formFrames = wrapper && watchFormFrames()

  function connect() {
    if (overlay || attempts >= 12) return
    attempts += 1
    port?.close()
    const channel = new MessageChannel()
    port = channel.port1
    channel.port1.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (port !== channel.port1 || !record(data)) return
      if (data.type === 'state' && isOverlayState(data.state)) {
        window.clearTimeout(retry)
        const send = (message: unknown) => channel.port1.postMessage(message)
        overlay ??= attachOverlay(document, {
          add: (selection) => send({ type: 'add', ...selection }),
          select: (id) => send({ type: 'select', id }),
          availability: (ids) => send({ type: 'availability', ids: [...ids] }),
          placement: (id, placement) => send({ type: 'placement', id, ...placement }),
        }, sourceTargets)
        overlay.update(data.state)
      } else if (data.type === 'locate' && isReviewAnchor(data.anchor)) {
        const { scrollX, scrollY } = data
        const scroll = typeof scrollX === 'number' && Math.abs(scrollX) <= 1000000
          && typeof scrollY === 'number' && Math.abs(scrollY) <= 1000000 ? { scrollX, scrollY } : undefined
        overlay?.locate(data.anchor, scroll, data.reference === true)
      }
    }
    connectToWorkspace(parentOrigin, channel.port2, wrapper)
    retry = window.setTimeout(connect, 400)
  }

  retry = window.setTimeout(connect, 0)
  window.addEventListener('pagehide', () => {
    window.clearTimeout(retry)
    port?.postMessage({ type: 'disconnect' })
    port?.close()
    overlay?.dispose()
    if (formFrames) formFrames.disconnect()
  }, { once: true })
}

const script = document.currentScript
const allowedOrigin = script?.getAttribute('data-review-origin')
if (allowedOrigin && window.parent !== window) {
  try {
    const parent = new URL(allowedOrigin)
    const localDevelopment = parent.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parent.hostname)
    if (parent.origin === allowedOrigin && (parent.protocol === 'https:' || localDevelopment)) {
      const wrapper = window.location.protocol === 'data:' && script?.getAttribute('data-review-wrapper')
      const wrapperUrl = wrapper ? new URL(wrapper) : undefined
      if (wrapperUrl && wrapperUrl.origin !== parent.origin) throw new Error('Invalid preview wrapper origin.')
      const sourceTargets = new Map<string, Element | null>()
      for (const element of document.querySelectorAll('[data-review-id]')) {
        const id = element.getAttribute('data-review-id')!
        sourceTargets.set(id, sourceTargets.has(id) ? null : element)
      }
      const start = () => startBridge(parent.origin, sourceTargets, wrapperUrl?.href)
      if (document.readyState === 'complete') start()
      else document.addEventListener('DOMContentLoaded', start, { once: true })
      window.addEventListener('pageshow', (event) => { if (event.persisted) start() })
    }
  } catch { /* An invalid origin leaves the published page unchanged. */ }
}
