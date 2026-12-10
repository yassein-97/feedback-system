import { ChevronDown, Folder } from 'lucide-react'
import type { PortfolioReview } from '../../../shared/portfolio.ts'
import { CanvasCard } from './CanvasCard.tsx'

export type ClientProject = PortfolioReview & { id: string }

export function ProjectSection({ project, token, bundled }: { project: ClientProject; token: string; bundled: boolean }) {
  const heading = 'portal-project-' + project.id
  const Heading = bundled ? 'h2' : 'h1'
  const unit = project.pages.length === 1 ? 'page' : 'pages'

  return <section className="portfolio-project min-w-0 not-first:border-t not-first:border-line not-first:pt-6" aria-labelledby={heading}>
    <header className="portfolio-project-header flex flex-wrap items-center gap-x-2.5 gap-y-2">
      <span className="portfolio-project-icon grid size-9 shrink-0 place-items-center rounded-panel border border-line bg-surface-raised text-muted">
        <Folder size={19} strokeWidth={1.6} aria-hidden="true" />
      </span>
      <div className="portfolio-project-title min-w-0 flex-[1_1_140px]">
        <Heading className="text-[16px]/[1.4] font-[650] tracking-[-.02em] wrap-anywhere text-ink" id={heading}>{project.name}</Heading>
        <p className="text-[12px] text-muted">{project.pages.length} landing {unit}</p>
      </div>
      {project.pages.length > 0 && <div className="portfolio-project-progress flex flex-wrap items-center gap-x-[13px] gap-y-1 text-[12px] text-muted max-[560px]:ms-[46px] max-[560px]:basis-[calc(100%-46px)] [&>span]:whitespace-nowrap [&>span]:tabular-nums">
        <span>{project.approvedPages} of {project.pages.length} {unit} approved</span>
        {project.deployedPages > 0 && <span>{project.deployedPages} {project.deployedPages === 1 ? 'page' : 'pages'} deployed</span>}
      </div>}
    </header>
    {project.pages.length ? <details className="portfolio-canvases group/canvases mt-6 max-[560px]:mt-4" open>
      <summary className="flex min-h-8 w-fit cursor-pointer list-none items-center gap-1.5 rounded-control text-[13px] font-[650] tracking-[.025em] uppercase [&::-webkit-details-marker]:hidden">
        <ChevronDown className="-rotate-90 group-open/canvases:rotate-0" size={15} aria-hidden="true" /> Landing Pages ({project.pages.length})
      </summary>
      <ul className="portfolio-canvas-grid m-0 mt-2 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,310px),1fr))] gap-6 p-0" role="list" aria-label={'Landing Pages for ' + project.name}>
        {project.pages.map((page) => <CanvasCard page={page} projectId={project.id}
          businessName={project.clientName?.trim() || project.name} token={token} bundled={bundled} key={page.id} />)}
      </ul>
    </details> : <p className="py-4 text-muted">There are no landing pages ready for review.</p>}
  </section>
}
