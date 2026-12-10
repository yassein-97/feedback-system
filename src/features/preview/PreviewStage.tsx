import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MessageSquarePlus } from 'lucide-react'
import { matchesViewport, viewportForWidth, viewportPresets } from '../../../shared/review-context.ts'
import type { ViewportDimensions, ViewportPreset } from '../../../shared/review-context.ts'
import type { Anchor, Mode, Preview, ReviewContext, Thread } from '../../../shared/review.ts'
import { attachOverlay } from './overlay.ts'
import type { DraftPlacement, DraftSelection, OverlayPin } from './overlay.ts'
import { listenForPreview } from './frame-channel.ts'
import { attachFormDrawer } from './form-drawer.ts'
import { reviewContext } from './element-context.ts'
import { CommentDraft } from './CommentDraft.tsx'
import type { SaveComment } from './CommentDraft.tsx'
import { captureReviewImage, supportsReviewCapture } from './capture-review.ts'
import { forgetComment, recoverComment, saveComment } from './comment-storage.ts'
import type { CommentText, SavedComment } from './comment-storage.ts'
import { DeviceSignoff } from './DeviceSignoff.tsx'
import type { FeedbackAuthor } from '../review/MessageForm.tsx'
import './preview.css'

export type LocateRequest = { anchor: Anchor; context?: ReviewContext; reference?: boolean; restoreViewport?: boolean }
const presetNames = Object.keys(viewportPresets) as ViewportPreset[]

function previewDocument(frame: HTMLIFrameElement, path: string) {
  const doc = frame.contentDocument
  if (!doc) return null
  const url = new URL(doc.URL)
  return url.origin === window.location.origin && url.pathname === path ? doc : null
}

export function PreviewStage({
  preview, versionId, mode, canComment, threads, selectedId, locate, guest, draftScope, reattaching,
  onSave, onReattach, onSelect, onAvailability, onViewport, deviceSignoff, phone, controlsHost, deviceSignoffHost,
  generalCommentHost, onOpenMobileGeneralComment,
}: {
  preview: Preview; versionId?: string; mode: Mode; canComment: boolean; threads: Thread[]
  selectedId?: string; locate?: LocateRequest; guest?: FeedbackAuthor; draftScope?: string; reattaching?: boolean
  onSave: SaveComment; onReattach: (anchor: Anchor, context?: ReviewContext) => void
  onSelect: (id: string) => void; onAvailability: (ids: Set<string>) => void
  onViewport: (dimensions: ViewportDimensions) => void
  deviceSignoff?: { pageId: string; token: string; onRecorded: () => void }
  phone: boolean; controlsHost: HTMLDivElement | null; deviceSignoffHost: HTMLDivElement | null
  generalCommentHost: HTMLDivElement | null; onOpenMobileGeneralComment: () => void
}) {
  const [chosen, setChosen] = useState<{ preset: ViewportPreset; lastLocate?: LocateRequest }>()
  const [room, setRoom] = useState<ViewportDimensions>({ width: 0, height: 0 })
  const [savedFallback, setSavedFallback] = useState(false)
  const [frameDoc, setFrameDoc] = useState<Document | null>(null)
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [connected, setConnected] = useState(false)
  const [draft, setDraft] = useState<{ id: string; selection: DraftSelection } | null>(null)
  const [placement, setPlacement] = useState<{ id: string; geometry: DraftPlacement }>()
  const [recovered, setRecovered] = useState<SavedComment>()
  const [persistenceError, setPersistenceError] = useState(false)
  const overlay = useRef<ReturnType<typeof attachOverlay> | null>(null)
  const formDrawer = useRef<ReturnType<typeof attachFormDrawer>>(undefined)
  const channel = useRef<ReturnType<typeof listenForPreview> | null>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const captureArea = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const importedRuntime = Boolean(preview.sourceUrl && !preview.isolated && !savedFallback)
  const formRuntime = importedRuntime && preview.embeddedForms === true
  const scripted = preview.isolated || importedRuntime
  const framePath = importedRuntime ? preview.path + (formRuntime ? 'interactive/forms/' : 'interactive/') : preview.path
  const commentMode = canComment && mode === 'comment'
  const blockedComment = scripted && !connected && commentMode
  const activeDraft = canComment ? draft : null
  const original = locate !== chosen?.lastLocate ? locate?.context : undefined
  const restoring = original && locate?.restoreViewport
  const activePreset = original && (!phone || restoring) ? viewportForWidth(original.width)
    : phone ? 'Mobile' : chosen?.preset ?? 'Desktop'
  const useRoom = phone || activePreset === 'Desktop'
  const defaultDimensions = useRoom ? room : viewportPresets[activePreset]
  // Keep older pins locatable when their phone orientation differs from the available viewport.
  const recorded = original && (restoring || (!phone && activePreset === 'Mobile' && !matchesViewport(original, defaultDimensions)))
    ? original : undefined
  const fluid = useRoom && !recorded
  const dimensions = recorded ?? defaultDimensions
  const { width, height } = dimensions
  const scale = fluid ? 1 : Math.min(1, room.width / width, room.height / height)

  useEffect(() => { onViewport({ width, height }) }, [width, height, onViewport])

  useEffect(() => {
    const element = canvas.current!
    const measure = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width)
      const height = Math.floor(entry.contentRect.height)
      setRoom((current) => current.width === width && current.height === height ? current : { width, height })
    })
    measure.observe(element)
    return () => measure.disconnect()
  }, [])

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
    if (!draftScope) return
    let inactive = false
    void recoverComment(draftScope).then((result) => {
      if (!inactive) setRecovered(result)
    }).catch(() => {
      if (!inactive) setPersistenceError(true)
    })
    return () => { inactive = true }
  }, [draftScope])

  const openDraft = useCallback((selection: DraftSelection) => {
    if (!canComment) return
    if (reattaching) {
      onReattach(selection.anchor, selection.context)
      return
    }
    if (!recovered) {
      const id = crypto.randomUUID()
      setDraft((current) => current ?? { id, selection })
    }
  }, [canComment, onReattach, reattaching, recovered])

  const add = useRef(openDraft)
  useEffect(() => { add.current = openDraft }, [openDraft])
  const moveDraft = useCallback((id: string, geometry: DraftPlacement) => setPlacement({ id, geometry }), [])

  useEffect(() => {
    onAvailability(new Set())
    if (!frameDoc) return
    const controller = attachOverlay(frameDoc, {
      add: (selection) => add.current(selection), select: onSelect, availability: onAvailability, placement: moveDraft,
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
  }, [frameDoc, preview.embeddedForms, onSelect, onAvailability, moveDraft])

  useEffect(() => {
    const iframe = frame.current
    if (!scripted || !iframe) return
    const expected = new URL(framePath, window.location.origin)
    const source = formRuntime ? () => {
      const wrapper = iframe.contentDocument
      if (wrapper?.URL !== expected.href) return null
      return wrapper.querySelector<HTMLIFrameElement>('iframe[data-review-runtime]')?.contentWindow ?? null
    } : iframe
    const controller = listenForPreview(source, expected, true, {
      ready: (active) => {
        setConnected(active)
        if (active) setLoadState('ready')
      },
      add: (selection) => add.current(selection), select: onSelect, availability: onAvailability, placement: moveDraft,
    })
    channel.current = controller
    return () => {
      channel.current = null
      controller.dispose()
    }
  }, [scripted, framePath, formRuntime, onSelect, onAvailability, moveDraft])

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
    const selection = activeDraft?.selection
    if (commentMode) formDrawer.current?.close()
    const state = {
      mode: commentMode ? 'comment' as const : 'browse' as const, threads: pins, selectedId, draft: selection?.anchor ?? null,
      spotlight: activeDraft && (selection?.anchor || selection?.targetBounds) ? { id: activeDraft.id, point: selection.point } : undefined,
    }
    overlay.current?.update(state)
    channel.current?.update(state)
  }, [frameDoc, scripted, framePath, commentMode, threads, selectedId, activeDraft,
    width, height, versionId])

  useEffect(() => {
    if (!locate || width < 1 || height < 1) return
    const request = requestAnimationFrame(() => {
      overlay.current?.locate(locate.anchor, locate.context, locate.reference)
      channel.current?.locate(locate.anchor, locate.context, locate.reference)
    })
    return () => cancelAnimationFrame(request)
  }, [locate, frameDoc, connected, width, height])

  function openGeneralComment() {
    if (recovered) return
    if (phone) onOpenMobileGeneralComment()
    const context = frameDoc?.defaultView ? reviewContext(frameDoc.defaultView)
      : { width: dimensions.width, height: dimensions.height, scrollX: 0, scrollY: 0 }
    setDraft({ id: crypto.randomUUID(), selection: {
      anchor: null, point: { x: 50, y: 50 }, context: context.width && context.height ? context : undefined,
    } })
  }

  function changeDraft(content: CommentText) {
    if (!draftScope || !draft) return
    void saveComment(draftScope, { ...content, selection: draft.selection }).catch(() => setPersistenceError(true))
  }

  function discardDraft() {
    setDraft(null)
    setRecovered(undefined)
    if (draftScope) void forgetComment(draftScope).catch(() => setPersistenceError(true))
  }

  const frameBounds = useCallback(() => frame.current?.getBoundingClientRect(), [])
  const generalComment = canComment && !recovered && !reattaching && <button type="button" className="icon-button"
    aria-label="General comment" title="General comment" onClick={openGeneralComment}>
    <MessageSquarePlus size={16} aria-hidden="true" />
  </button>
  const showDeviceSignoff = deviceSignoff && versionId && width > 0 && height > 0 && loadState === 'ready' && connected

  return <section className="preview-stage" aria-label="Landing page preview">
    {controlsHost && !phone && createPortal(<div className="segments preview-viewports" role="group" aria-label="Preview viewport">
      {presetNames.map((name) => <button key={name} type="button" aria-pressed={activePreset === name}
        onClick={() => setChosen({ preset: name, lastLocate: locate })}>{name}</button>)}
    </div>, controlsHost)}
    {generalCommentHost && createPortal(generalComment, generalCommentHost)}
    {!phone && deviceSignoffHost && showDeviceSignoff && createPortal(
      <DeviceSignoff key={`${versionId}:${width}x${height}`} dimensions={dimensions} versionId={versionId} {...deviceSignoff} />,
      deviceSignoffHost,
    )}
    {!draft && recovered && canComment && <div className="preview-status preview-draft-recovery" role="status">
      <span>Saved comment draft</span>
      <button type="button" className="button button-small" onClick={() => {
        const selection = recovered.selection
        if (selection.anchor || selection.targetBounds) {
          overlay.current?.locate(selection.anchor, selection.context)
          channel.current?.locate(selection.anchor, selection.context)
        }
        setDraft({ id: crypto.randomUUID(), selection })
      }}>Resume draft</button>
      <button type="button" className="button button-small" onClick={discardDraft}>Discard draft</button>
    </div>}
    {loadState === 'loading' && <p role="status" className="preview-status preview-loading-status">Loading preview…</p>}
    {loadState === 'unavailable' && <p role="status" className="preview-status">Comment positions are unavailable here. Refresh this review to return to the landing page.</p>}
    {scripted && !connected && loadState === 'ready' && <p role="status" className="preview-status preview-loading-status">
      {preview.isolated ? 'You can leave a general comment while the preview connects.' : 'Connecting preview feedback…'}
    </p>}
    <div className={'preview-canvas' + (fluid ? ' preview-fluid' : '')} ref={canvas}>
      <div className="preview-frame" ref={captureArea} aria-busy={loadState === 'loading'} data-comment-disabled={blockedComment}
        style={fluid ? undefined : { width: width * scale, height: height * scale }}>
        <iframe ref={frame} key={framePath} src={framePath} title={preview.name + ' preview'} referrerPolicy="no-referrer"
          sandbox={formRuntime ? 'allow-scripts allow-same-origin' : scripted ? 'allow-scripts' : undefined}
          style={fluid ? undefined : { width, height, transform: `scale(${scale})` }}
          tabIndex={loadState === 'loading' || blockedComment ? -1 : undefined}
          onLoad={(event) => {
            if (scripted) {
              if (!formRuntime) channel.current?.frameLoaded()
              setLoadState('ready')
              return
            }
            const doc = previewDocument(event.currentTarget, framePath)
            setFrameDoc(doc)
            setLoadState(doc ? 'ready' : 'unavailable')
          }} />
      </div>
    </div>
    {activeDraft && <CommentDraft draft={activeDraft.selection} placement={placement?.id === activeDraft.id ? placement.geometry : undefined}
      frameBounds={frameBounds} guest={guest} recovered={recovered} persistenceError={persistenceError}
      captureScreenshot={preview.isolated && supportsReviewCapture() ? (signal) => {
        if (!captureArea.current) throw new Error('Wait for the preview to load before capturing a screenshot.')
        return captureReviewImage(captureArea.current, signal)
      } : undefined}
      onDraftChange={changeDraft} onSave={onSave} onClose={discardDraft} />}
  </section>
}
