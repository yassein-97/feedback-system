import { Check } from 'lucide-react'
import { useEffect, useId, useRef, useState, type Ref } from 'react'

export function ApprovalButton({ buttonRef, canApprove, requiredCount, onApprove }: {
  buttonRef: Ref<HTMLButtonElement>
  canApprove: boolean
  requiredCount: number
  onApprove: () => void
}) {
  const control = useRef<HTMLDivElement>(null)
  const reasonId = useId()
  const [showReason, setShowReason] = useState(false)
  const blocked = requiredCount > 0

  useEffect(() => {
    if (!showReason) return
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setShowReason(false)
    }
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !control.current?.contains(event.target)) setShowReason(false)
    }
    document.addEventListener('keydown', dismissOnEscape)
    document.addEventListener('pointerdown', dismissOutside)
    return () => {
      document.removeEventListener('keydown', dismissOnEscape)
      document.removeEventListener('pointerdown', dismissOutside)
    }
  }, [showReason])

  return <div className="approval-control relative flex" ref={control}
    onPointerEnter={(event) => {
      if (blocked && event.pointerType !== 'touch') setShowReason(true)
    }}
    onPointerLeave={(event) => {
      if (event.pointerType !== 'touch' && !event.currentTarget.querySelector(':focus-visible')) setShowReason(false)
    }}>
    <button ref={buttonRef} type="button" className="button button-small button-primary approve-page whitespace-nowrap" aria-label="Approve Page"
      title={blocked ? undefined : 'Approve Page'} disabled={!canApprove && !blocked}
      aria-disabled={blocked || undefined} aria-describedby={blocked ? reasonId : undefined}
      onFocus={() => { if (blocked) setShowReason(true) }} onBlur={() => setShowReason(false)}
      onClick={() => {
        if (blocked) setShowReason(true)
        else if (canApprove) onApprove()
      }}>
      <Check size={17} aria-hidden="true" /><span className="approve-label">Approve<span className="approve-page-word"> Page</span></span>
    </button>
    {blocked && <span id={reasonId} role="tooltip" className="approval-reason absolute right-0 bottom-full z-[1] w-max max-w-[calc(100vw-24px)] pb-[7px] text-[12px] leading-[1.4]" hidden={!showReason}>
      <span className="block rounded-control bg-[var(--ink)] px-2 py-1 text-white [box-shadow:var(--shadow-button)]">{requiredCount} required {requiredCount === 1 ? 'comment' : 'comments'} open</span>
    </span>}
  </div>
}
