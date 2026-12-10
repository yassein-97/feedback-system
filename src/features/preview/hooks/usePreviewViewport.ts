import { useEffect, useRef, useState } from 'react'
import { matchesViewport, viewportForWidth, viewportPresets } from '../../../../shared/review-context.ts'
import type { ViewportDimensions, ViewportPreset } from '../../../../shared/review-context.ts'
import type { LocateRequest } from '../types.ts'

export function usePreviewViewport({ phone, locate, onViewport }: {
  phone: boolean; locate?: LocateRequest; onViewport: (dimensions: ViewportDimensions) => void
}) {
  const canvas = useRef<HTMLDivElement>(null)
  const [chosen, setChosen] = useState<{ preset: ViewportPreset; lastLocate?: LocateRequest }>()
  const [room, setRoom] = useState<ViewportDimensions>({ width: 0, height: 0 })
  const original = locate !== chosen?.lastLocate ? locate?.context : undefined
  const restoring = original && locate?.restoreViewport
  const preset = original && (!phone || restoring) ? viewportForWidth(original.width)
    : phone ? 'Mobile' : chosen?.preset ?? 'Desktop'
  const useRoom = phone || preset === 'Desktop'
  const defaultDimensions = useRoom ? room : viewportPresets[preset]
  // Keep a matching phone layout fluid when jumping to a saved pin.
  const restoreExact = restoring && !phone
  const restoreDifferentLayout = original && (restoring || (!phone && preset === 'Mobile'))
    && !matchesViewport(original, defaultDimensions)
  const recorded = restoreExact || restoreDifferentLayout ? original : undefined
  const fluid = useRoom && !recorded
  const dimensions = recorded ?? defaultDimensions
  const { width, height } = dimensions
  const scale = fluid ? 1 : Math.min(1, room.width / width, room.height / height)

  useEffect(() => { onViewport({ width, height }) }, [width, height, onViewport])

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const measure = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width)
      const height = Math.floor(entry.contentRect.height)
      setRoom((current) => current.width === width && current.height === height ? current : { width, height })
    })
    measure.observe(element)
    return () => measure.disconnect()
  }, [])

  function selectPreset(preset: ViewportPreset) {
    setChosen({ preset, lastLocate: locate })
  }

  return { canvas, dimensions, fluid, preset, scale, selectPreset }
}
