import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { MessageSquarePlus } from 'lucide-react'
import type { ViewportDimensions } from '../../../shared/review-context.ts'
import type { Anchor, Mode, Preview, ReviewContext, Thread } from '../../../shared/review.ts'
import type { FeedbackAuthor } from '../review/MessageForm.tsx'
import { captureReviewImage, supportsReviewCapture } from './capture-review.ts'
import { CommentDraft } from './components/CommentDraft.tsx'
import type { SaveComment } from './components/CommentDraft.tsx'
import { DeviceSignoff } from './components/DeviceSignoff.tsx'
import { PreviewStatus, SavedDraftNotice } from './components/PreviewStatus.tsx'
import { ViewportControls } from './components/ViewportControls.tsx'
import { reviewContext } from './element-context.ts'
import { usePreviewDraft } from './hooks/usePreviewDraft.ts'
import { usePreviewFrame } from './hooks/usePreviewFrame.ts'
import { usePreviewViewport } from './hooks/usePreviewViewport.ts'
import type { LocateRequest } from './types.ts'

export type { LocateRequest } from './types.ts'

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
  const captureArea = useRef<HTMLDivElement>(null)
  const { canvas, dimensions, fluid, preset, scale, selectPreset } = usePreviewViewport({ phone, locate, onViewport })
  const draft = usePreviewDraft({ canComment, draftScope, reattaching, onReattach })
  const frame = usePreviewFrame({
    preview, threads, selectedId, versionId, locate, dimensions,
    commentMode: canComment && mode === 'comment', draft: draft.active,
    onAdd: draft.open, onPlacement: draft.move, onSelect, onAvailability,
  })
  const { width, height } = dimensions
  const loading = frame.loadState === 'loading'
  const canSignOff = !phone && deviceSignoff && versionId && width > 0 && height > 0
    && frame.loadState === 'ready' && frame.connected

  function openGeneralComment() {
    if (draft.recovered) return
    if (phone) onOpenMobileGeneralComment()
    const view = frame.frameDoc?.defaultView
    const context = view ? reviewContext(view) : { width, height, scrollX: 0, scrollY: 0 }
    draft.begin({ anchor: null, point: { x: 50, y: 50 }, context: context.width && context.height ? context : undefined })
  }

  function resumeDraft() {
    const selection = draft.recovered?.selection
    if (!selection) return
    if (selection.anchor || selection.targetBounds) frame.locatePin(selection.anchor, selection.context)
    draft.begin(selection)
  }

  function captureScreenshot(signal: AbortSignal) {
    if (!captureArea.current) throw new Error('Wait for the preview to load before capturing a screenshot.')
    return captureReviewImage(captureArea.current, signal)
  }

  return <section className="preview-stage relative flex min-h-0 min-w-0 flex-1 flex-col bg-surface" aria-label="Landing page preview">
    {controlsHost && !phone && createPortal(<ViewportControls selected={preset} onSelect={selectPreset} />, controlsHost)}
    {generalCommentHost && canComment && !draft.recovered && !reattaching && createPortal(
      <button type="button" className="icon-button" aria-label="General comment" title="General comment" onClick={openGeneralComment}>
        <MessageSquarePlus size={16} aria-hidden="true" />
      </button>,
      generalCommentHost,
    )}
    {deviceSignoffHost && canSignOff && createPortal(
      <DeviceSignoff key={`${versionId}:${width}x${height}`} dimensions={dimensions} versionId={versionId} {...deviceSignoff} />,
      deviceSignoffHost,
    )}
    {!draft.active && draft.recovered && canComment && <SavedDraftNotice onResume={resumeDraft} onDiscard={draft.discard} />}
    <PreviewStatus state={frame.loadState} connecting={Boolean(frame.scripted && !frame.connected)} isolated={preview.isolated} />
    <div className={`preview-canvas flex min-h-0 flex-1 items-center justify-center overflow-hidden ${fluid ? 'preview-fluid' : 'p-2'}`} ref={canvas}>
      <div className={`preview-frame isolate flex-none overflow-hidden bg-white [transform-style:flat] ${fluid ? 'size-full' : '[outline:1px_solid_var(--line)]'}`}
        ref={captureArea} aria-busy={loading} data-comment-disabled={frame.blockedComment}
        style={fluid ? undefined : { width: width * scale, height: height * scale }}>
        <iframe ref={frame.iframe} key={frame.framePath} src={frame.framePath} title={preview.name + ' preview'}
          className={`block size-full origin-top-left border-0 ${loading || frame.blockedComment ? 'pointer-events-none' : ''}`}
          referrerPolicy="no-referrer" sandbox={frame.sandbox}
          style={fluid ? undefined : { width, height, transform: `scale(${scale})` }}
          tabIndex={loading || frame.blockedComment ? -1 : undefined}
          onLoad={(event) => frame.onLoad(event.currentTarget)} />
      </div>
    </div>
    {draft.active && <CommentDraft draft={draft.active.selection} placement={draft.placement}
      frameBounds={frame.frameBounds} guest={guest} recovered={draft.recovered} persistenceError={draft.persistenceError}
      captureScreenshot={preview.isolated && supportsReviewCapture() ? captureScreenshot : undefined}
      onDraftChange={draft.save} onSave={onSave} onClose={draft.discard} />}
  </section>
}
