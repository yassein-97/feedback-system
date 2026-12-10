import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { matchesViewport } from '../../../../shared/review-context.ts'
import type { ViewportDimensions } from '../../../../shared/review-context.ts'
import type { Anchor, Preview, ReviewContext, Thread } from '../../../../shared/review.ts'
import { attachFormDrawer } from '../form-drawer.ts'
import { listenForPreview } from '../frame-channel.ts'
import { attachOverlay } from '../overlay.ts'
import type { DraftPlacement, DraftSelection, OverlayPin, OverlayState } from '../overlay.ts'
import type { LocateRequest, PreviewDraft, PreviewLoadState } from '../types.ts'

function previewDocument(frame: HTMLIFrameElement, path: string) {
  const doc = frame.contentDocument
  if (!doc) return null
  const url = new URL(doc.URL)
  return url.origin === window.location.origin && url.pathname === path ? doc : null
}

export function usePreviewFrame({
  preview, commentMode, threads, selectedId, versionId, draft, locate, dimensions, onAdd, onPlacement, onSelect, onAvailability,
}: {
  preview: Preview; commentMode: boolean; threads: Thread[]; selectedId?: string; versionId?: string
  draft: PreviewDraft | null; locate?: LocateRequest; dimensions: ViewportDimensions
  onAdd: (selection: DraftSelection) => void; onPlacement: (id: string, geometry: DraftPlacement) => void
  onSelect: (id: string) => void; onAvailability: (ids: Set<string>) => void
}) {
  const [savedFallback, setSavedFallback] = useState(false)
  const [frameDoc, setFrameDoc] = useState<Document | null>(null)
  const [loadState, setLoadState] = useState<PreviewLoadState>('loading')
  const [connected, setConnected] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const overlay = useRef<ReturnType<typeof attachOverlay> | null>(null)
  const formDrawer = useRef<ReturnType<typeof attachFormDrawer>>(undefined)
  const channel = useRef<ReturnType<typeof listenForPreview> | null>(null)
  const addDraft = useEffectEvent(onAdd)
  const importedRuntime = Boolean(preview.sourceUrl && !preview.isolated && !savedFallback)
  const formRuntime = importedRuntime && preview.embeddedForms === true
  const scripted = preview.isolated || importedRuntime
  const framePath = importedRuntime ? preview.path + (formRuntime ? 'interactive/forms/' : 'interactive/') : preview.path
  const { width, height } = dimensions

  useEffect(() => {
    const element = frame.current
    if (scripted || loadState !== 'loading' || !element) return
    // A same-origin document can be annotated once parsed, even while its images are loading.
    const deadline = performance.now() + 15_000
    const timer = window.setInterval(() => {
      const doc = previewDocument(element, framePath)
      if (doc && doc.readyState !== 'loading') {
        window.clearInterval(timer)
        setFrameDoc(doc)
        setLoadState('ready')
      } else if (performance.now() >= deadline) {
        window.clearInterval(timer)
      }
    }, 50)
    return () => window.clearInterval(timer)
  }, [scripted, loadState, framePath])

  useEffect(() => {
    onAvailability(new Set())
    if (!frameDoc) return
    const controller = attachOverlay(frameDoc, {
      add: (selection) => addDraft(selection), select: onSelect, availability: onAvailability, placement: onPlacement,
    })
    const drawer = preview.embeddedForms ? attachFormDrawer(frameDoc) : undefined
    formDrawer.current = drawer
    overlay.current = controller
    return () => {
      overlay.current = null
      formDrawer.current = undefined
      drawer?.dispose()
      controller.dispose()
    }
  }, [frameDoc, preview.embeddedForms, onSelect, onAvailability, onPlacement])

  useEffect(() => {
    const iframe = frame.current
    if (!scripted || !iframe) return
    const expected = new URL(framePath, window.location.origin)
    // The booking form has a same-origin wrapper around the sandboxed preview.
    const source = formRuntime ? () => {
      const wrapper = iframe.contentDocument
      if (wrapper?.URL !== expected.href) return null
      return wrapper.querySelector<HTMLIFrameElement>('iframe[data-review-runtime]')?.contentWindow ?? null
    } : iframe
    const controller = listenForPreview(source, expected, {
      ready: (active) => {
        setConnected(active)
        if (active) setLoadState('ready')
      },
      add: (selection) => addDraft(selection), select: onSelect, availability: onAvailability, placement: onPlacement,
    })
    channel.current = controller
    return () => {
      channel.current = null
      controller.dispose()
    }
  }, [scripted, framePath, formRuntime, onSelect, onAvailability, onPlacement])

  useEffect(() => {
    if (!scripted || preview.isolated || connected || loadState !== 'ready') return
    const timer = window.setTimeout(() => {
      setLoadState('loading')
      setSavedFallback(true)
    }, 5000)
    return () => window.clearTimeout(timer)
  }, [scripted, preview.isolated, connected, loadState])

  useEffect(() => {
    const pins: OverlayPin[] = threads.filter(({ context, anchorContext }) => {
      const pinContext = anchorContext ?? context
      return !pinContext || matchesViewport(pinContext, { width, height })
    }).map(({ id, number, status, anchor, originVersionId, reattached }) => ({
      id, number, status, anchor, reference: Boolean(!reattached && originVersionId && originVersionId !== versionId),
    }))
    if (commentMode) formDrawer.current?.close()
    const selection = draft?.selection
    const state: OverlayState = {
      mode: commentMode ? 'comment' : 'browse', threads: pins, selectedId, draft: selection?.anchor ?? null,
      spotlight: draft && (selection?.anchor || selection?.targetBounds) ? { id: draft.id, point: selection.point } : undefined,
    }
    overlay.current?.update(state)
    channel.current?.update(state)
  }, [frameDoc, scripted, framePath, commentMode, threads, selectedId, draft, width, height, versionId])

  const locatePin = useCallback((anchor: Anchor, context?: ReviewContext, reference?: boolean) => {
    overlay.current?.locate(anchor, context, reference)
    channel.current?.locate(anchor, context, reference)
  }, [])

  useEffect(() => {
    if (!locate || width < 1 || height < 1) return
    const request = requestAnimationFrame(() => locatePin(locate.anchor, locate.context, locate.reference))
    return () => cancelAnimationFrame(request)
  }, [locate, frameDoc, connected, width, height, locatePin])

  function onLoad(iframe: HTMLIFrameElement) {
    if (scripted) {
      if (!formRuntime) channel.current?.frameLoaded()
      setLoadState('ready')
      return
    }
    const doc = previewDocument(iframe, framePath)
    setFrameDoc(doc)
    setLoadState(doc ? 'ready' : 'unavailable')
  }

  const sandbox = formRuntime ? 'allow-scripts allow-same-origin' : scripted ? 'allow-scripts' : undefined
  const blockedComment = scripted && !connected && commentMode
  const frameBounds = useCallback(() => frame.current?.getBoundingClientRect(), [])
  return { iframe: frame, frameDoc, framePath, sandbox, blockedComment, connected, scripted, loadState, locatePin, onLoad, frameBounds }
}
