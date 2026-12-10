import { useEffect, useRef } from 'react'
import Swal from 'sweetalert2'
import './resolution-toast.css'

export function ReviewResolutionToast({ onDismiss }: { onDismiss: () => void }) {
  const toastHost = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const target = toastHost.current
    if (!target) return

    void Swal.fire({
      target,
      toast: true,
      position: 'bottom-end',
      icon: 'success',
      iconHtml: '✓',
      titleText: 'All requested changes have been resolved.',
      text: 'Please review the updated page.',
      showConfirmButton: false,
      showCloseButton: true,
      closeButtonAriaLabel: 'Dismiss review notification',
      customClass: { popup: 'review-resolution-toast' },
      showClass: { popup: '', icon: '' },
      hideClass: { popup: '' },
    }).then(({ dismiss }) => {
      if (dismiss === Swal.DismissReason.close && target.isConnected) onDismiss()
    })

    return () => {
      if (target.contains(Swal.getPopup())) Swal.close()
    }
  }, [onDismiss])

  return <div className="review-toast-layer" ref={toastHost} />
}
