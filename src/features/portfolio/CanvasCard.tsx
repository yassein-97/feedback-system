import { useId } from 'react'
import { ArrowUpRight, MessageSquare } from 'lucide-react'
import type { PortfolioPage } from '../../../shared/portfolio.ts'
import { ReviewStatusBadge } from '../review/ReviewStatusBadge.tsx'
import { ProjectThumbnail } from './ProjectThumbnail.tsx'

const canvasDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const fullDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })

export function CanvasCard({ page, projectId, businessName, token, bundled }: {
  page: PortfolioPage; projectId: string; businessName: string; token: string; bundled: boolean
}) {
  const metadataId = useId()
  const businessId = useId()
  const query = new URLSearchParams({ project: projectId })
  if (bundled) query.set('from', 'client-projects')
  const path = `/review/${page.id}?${query}#${token}`
  const Heading = bundled ? 'h3' : 'h2'
  const showBusiness = businessName && !page.name.toLowerCase().includes(businessName.toLowerCase())
  const date = new Date(page.createdAt)
  const commentCount = `${page.commentCount} total ${page.commentCount === 1 ? 'comment' : 'comments'}`

  return <li className="portfolio-canvas min-w-0 only:col-span-full only:w-[min(100%,456px)]">
    <a className="portfolio-canvas-link block rounded-panel no-underline" href={path} aria-label={'Open review for ' + page.name}
      aria-describedby={showBusiness ? `${businessId} ${metadataId}` : metadataId}>
      <span className="portfolio-canvas-preview relative isolate grid aspect-3/2 overflow-hidden rounded-panel border border-line bg-surface-raised p-[clamp(8px,2vw,12px)]">
        <ProjectThumbnail token={token} path={page.hasThumbnail ? `/portfolios/${projectId}/review/${page.id}/thumbnail` : undefined} />
        <span className="portfolio-canvas-overlay invisible absolute inset-0 grid place-items-center bg-nav-surface/82 text-white">
          <span className="portfolio-canvas-context absolute inset-x-2.5 top-2.5 flex flex-wrap items-center justify-end gap-x-1.5 gap-y-[5px]">
            <span className="portfolio-canvas-version inline-flex min-w-0 max-w-full gap-[5px] rounded-control bg-nav-surface px-[7px] py-[3px] text-[11px]/[1.4] whitespace-nowrap" title={page.versionName ?? undefined}>
              {page.versionNumber === null ? 'No version' : 'Version ' + page.versionNumber}
              {page.versionName && <span className="portfolio-canvas-version-name min-w-0 truncate">· {page.versionName}</span>}
            </span>
            <ReviewStatusBadge status={page.reviewStatus} />
          </span>
          <span className="button button-primary portfolio-canvas-action min-h-[42px] gap-[7px]" aria-hidden="true">
            Open review <ArrowUpRight size={17} />
          </span>
          {page.pathLabel && <span className="portfolio-canvas-path absolute inset-x-3 bottom-3 truncate text-center text-[13px] font-[550]" title={page.pathLabel}>{page.pathLabel}</span>}
        </span>
      </span>
      <Heading className="portfolio-canvas-title mt-[11px] text-[16px]/[1.35] font-[550] wrap-anywhere">
        {page.name}{showBusiness && <> <span aria-hidden="true">|</span> <span id={businessId}>{businessName}</span></>}
      </Heading>
      <p className="portfolio-canvas-meta mt-[3px] flex flex-wrap items-center gap-x-[5px] text-[14px]/[1.4] text-muted" id={metadataId}>
        <time dateTime={page.createdAt} title={fullDate.format(date)}>{canvasDate.format(date)}</time>
        <span aria-hidden="true">·</span>
        <span className="portfolio-comment-count inline-flex items-center gap-1 tabular-nums" title={commentCount}>
          <MessageSquare size={15} aria-hidden="true" /> {page.commentCount}
          <span className="sr-only"> total {page.commentCount === 1 ? 'comment' : 'comments'}</span>
        </span>
      </p>
    </a>
  </li>
}
