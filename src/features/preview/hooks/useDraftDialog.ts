import { useLayoutEffect, useRef } from 'react'
import { phoneViewportQuery } from '../../../../shared/review-context.ts'
import type { DraftPlacement } from '../overlay.ts'

export function useDraftDialog(placement: DraftPlacement, frameBounds: () => DOMRect | undefined) {
  const popup = useRef<HTMLDialogElement>(null)
  const { point: { x: percentX, y: percentY }, targetBounds: target } = placement

  useLayoutEffect(() => {
    const dialog = popup.current
    if (!dialog) return
    const input = dialog.querySelector('textarea')
    // Native dialog focus can select the editor before the mobile keyboard positions itself.
    input?.setAttribute('autofocus', '')
    dialog.showModal()
    if (document.activeElement !== input) input?.focus({ preventScroll: true })
    return () => dialog.close()
  }, [])

  useLayoutEffect(() => {
    const dialog = popup.current
    if (!dialog) return
    const margin = 8
    const gap = 12

    const place = () => {
      const viewport = window.visualViewport
      const viewportWidth = viewport?.width ?? document.documentElement.clientWidth
      const viewportHeight = viewport?.height ?? document.documentElement.clientHeight
      const viewportLeft = viewport?.offsetLeft ?? 0
      const viewportTop = viewport?.offsetTop ?? 0

      if (window.matchMedia(phoneViewportQuery).matches) {
        const verticalMargin = viewportHeight < 320 ? 8 : 12
        dialog.toggleAttribute('data-compact', viewportHeight <= 260)
        dialog.style.maxWidth = Math.max(1, viewportWidth - 24) + 'px'
        dialog.style.maxHeight = Math.max(1, viewportHeight - verticalMargin * 2) + 'px'
        dialog.style.left = viewportLeft + viewportWidth / 2 + 'px'
        dialog.style.top = viewportTop + viewportHeight / 2 + 'px'
        return
      }

      const leftEdge = viewportLeft + margin
      const topEdge = viewportTop + margin
      const availableHeight = Math.max(1, viewportHeight - margin * 2)
      dialog.style.maxWidth = Math.max(1, viewportWidth - margin * 2) + 'px'
      dialog.style.maxHeight = availableHeight + 'px'
      const { width, height } = dialog.getBoundingClientRect()
      const maxLeft = leftEdge + viewportWidth - width - margin * 2
      const maxTop = topEdge + viewportHeight - height - margin * 2
      const frame = frameBounds()
      const x = (percent: number) => frame?.width ? frame.left + frame.width * percent / 100 : viewportLeft + viewportWidth / 2
      const y = (percent: number) => frame?.height ? frame.top + frame.height * percent / 100 : viewportTop + viewportHeight / 2
      const markerX = x(percentX)
      const markerY = y(percentY)
      const selection = {
        left: x(target?.left ?? percentX), right: x(target?.right ?? percentX),
        top: y(target?.top ?? percentY), bottom: y(target?.bottom ?? percentY),
      }
      const marker = { left: markerX - gap, right: markerX + gap, top: markerY - gap, bottom: markerY + gap }
      function around({ left, right, top, bottom }: typeof selection) {
        return [
          { left: right + gap, top: markerY - gap }, { left: left - gap - width, top: markerY - gap },
          { left: markerX - gap, top: bottom + gap }, { left: markerX - gap, top: top - gap - height },
        ]
      }
      const positions = [
        ...around({ left: markerX, right: markerX, top: markerY, bottom: markerY }), ...around(selection),
      ].map((position) => {
        const left = Math.max(leftEdge, Math.min(position.left, maxLeft))
        const top = Math.max(topEdge, Math.min(position.top, maxTop))
        const right = left + width
        const bottom = top + height
        const overlap = (box: typeof selection) =>
          Math.max(0, Math.min(right, box.right) - Math.max(left, box.left))
          * Math.max(0, Math.min(bottom, box.bottom) - Math.max(top, box.top))
        return {
          left, top, markerOverlap: overlap(marker), selectionOverlap: overlap(selection),
          distance: Math.hypot(Math.max(0, left - markerX, markerX - right), Math.max(0, top - markerY, markerY - bottom)),
        }
      })
      const [best] = positions.sort((a, b) => a.markerOverlap - b.markerOverlap
        || Number(a.selectionOverlap > 0) - Number(b.selectionOverlap > 0)
        || a.distance - b.distance || a.selectionOverlap - b.selectionOverlap)
      dialog.style.left = best.left + 'px'
      dialog.style.top = best.top + 'px'
    }

    place()
    const observer = new ResizeObserver(place)
    observer.observe(dialog)
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    window.visualViewport?.addEventListener('scroll', place)
    return () => {
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('scroll', place)
      observer.disconnect()
    }
  }, [percentX, percentY, target, frameBounds])

  return popup
}
