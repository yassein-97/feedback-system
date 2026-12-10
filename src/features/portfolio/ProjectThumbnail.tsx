import { useEffect, useRef, useState } from 'react'
import { LayoutTemplate } from 'lucide-react'
import { requestBlob } from '../../shared/api/client.ts'

export function ProjectThumbnail({ path, token }: { path?: string; token: string }) {
  const [image, setImage] = useState('')
  const container = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const element = container.current
    if (!path || !element) return

    const controller = new AbortController()
    let objectUrl: string | undefined
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      requestBlob(path, { token, signal: controller.signal }).then((blob) => {
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setImage(objectUrl)
      }).catch(() => { /* Keep the placeholder when a thumbnail is unavailable. */ })
    }, { rootMargin: '120px' })
    observer.observe(element)

    return () => {
      observer.disconnect()
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [path, token])

  return <span className="portfolio-thumbnail grid min-h-0 min-w-0 place-items-center overflow-hidden text-muted" ref={container}>
    {image ? <img className="block size-full object-cover object-top" alt="" src={image} decoding="async" onError={() => setImage('')} />
      : <LayoutTemplate size={19} strokeWidth={1.5} aria-hidden="true" />}
  </span>
}
