import type { PreviewLoadState } from '../types.ts'

const statusClass = 'preview-status shrink-0 border-b border-solid border-line bg-white px-[13px] py-1.5 text-[12px] text-muted'

export function PreviewStatus({ state, connecting, isolated }: {
  state: PreviewLoadState; connecting: boolean; isolated?: boolean
}) {
  if (state === 'unavailable') {
    return <p role="status" className={statusClass}>
      Comment positions are unavailable here. Refresh this review to return to the landing page.
    </p>
  }
  if (state === 'ready' && !connecting) return null

  const message = state === 'loading' ? 'Loading preview\u2026' : isolated
    ? 'You can leave a general comment while the preview connects.'
    : 'Connecting preview feedback\u2026'

  return <p role="status" className={statusClass + ' preview-loading-status pointer-events-none absolute inset-x-0 top-0 z-1'}>
    {message}
  </p>
}

export function SavedDraftNotice({ onResume, onDiscard }: { onResume: () => void; onDiscard: () => void }) {
  return <div className={statusClass + ' preview-draft-recovery flex flex-wrap items-center gap-[7px]'} role="status">
    <span>Saved comment draft</span>
    <button type="button" className="button button-small" onClick={onResume}>Resume draft</button>
    <button type="button" className="button button-small" onClick={onDiscard}>Discard draft</button>
  </div>
}