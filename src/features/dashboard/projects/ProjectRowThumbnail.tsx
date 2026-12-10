import { useState } from 'react'
import { LayoutTemplate } from 'lucide-react'

export function ProjectRowThumbnail({ src }: { src?: string }) {
  const [failedImage, setFailedImage] = useState<string>()
  return <span className="project-thumbnail grid h-[36px] w-[62px] shrink-0 place-items-center overflow-hidden rounded-control border border-line bg-surface-raised text-muted">
    {src && src !== failedImage
      ? <img className="block size-full object-cover object-top" src={src} alt="" loading="lazy" decoding="async"
        onError={() => setFailedImage(src)} />
      : <LayoutTemplate size={18} strokeWidth={1.4} aria-hidden="true" />}
  </span>
}
