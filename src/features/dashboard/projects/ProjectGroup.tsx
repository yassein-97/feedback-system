import { Folder } from 'lucide-react'
import type { Portfolio } from '../../../../shared/portfolio.ts'
import type { Project } from '../../../../shared/review.ts'
import { ProjectRow } from './ProjectRow.tsx'
import type { PageAction } from './project-actions.ts'

export function ProjectGroup({ id, portfolio, pages, pageCount, onOpen, onAction }: {
  id: string; portfolio?: Portfolio; pages: Project[]; pageCount: number
  onOpen: (id: string) => void; onAction: (action: PageAction, id: string) => void
}) {
  const name = portfolio?.name ?? pages[0].name
  const visibleCount = pages.length
  const titleId = 'project-group-' + id

  return <section className="project-group min-w-0 rounded-panel border border-line bg-white shadow-card" aria-labelledby={titleId}>
    <header className="project-group-header flex flex-wrap items-center gap-x-[10px] gap-y-[6px] px-[14px] py-[11px]">
      <span className="grid size-[34px] shrink-0 place-items-center rounded-panel border border-line bg-surface-raised text-muted">
        <Folder size={18} strokeWidth={1.6} aria-hidden="true" />
      </span>
      <div className="project-group-identity min-w-0 flex-[1_1_150px] [overflow-wrap:anywhere]">
        <h2 id={titleId} className="text-[16px] font-[650] leading-[1.35] tracking-[-0.015em]">{name}</h2>
        <p className="text-[12px] text-muted">{portfolio?.clientName || 'Client not set'}</p>
      </div>
      <p className="project-group-count text-[12px] tabular-nums text-muted">
        {visibleCount === pageCount ? pageCount : `${visibleCount} of ${pageCount}`} landing {pageCount === 1 ? 'page' : 'pages'}
      </p>
    </header>
    <table className="project-table w-full table-fixed border-separate border-spacing-0 text-left" role="table" aria-label={'Landing pages for ' + name}>
      <thead role="rowgroup"><tr>
        <th scope="col">Landing page</th>
        <th scope="col">Review status</th>
        <th scope="col" className="project-sharing-cell">Sharing</th>
        <th scope="col" className="project-comments-cell">Open comments</th>
        <th scope="col" className="project-date-cell">Created</th>
        <th scope="col" className="project-actions-cell">Actions</th>
      </tr></thead>
      <tbody role="rowgroup">{pages.map((page) => <ProjectRow key={page.id} project={page} cancelled={Boolean(portfolio?.cancelledAt)}
        onOpen={() => onOpen(page.id)} onShare={() => onAction('share', page.id)} onRename={() => onAction('rename', page.id)}
        onArchive={() => onAction('archive', page.id)} onDelete={() => onAction('delete', page.id)} />)}</tbody>
    </table>
  </section>
}
