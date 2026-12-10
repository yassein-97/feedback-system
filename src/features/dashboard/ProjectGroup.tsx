import { Folder } from 'lucide-react'
import type { Portfolio } from '../../../shared/portfolio.ts'
import type { Project } from '../../../shared/review.ts'
import { ProjectRow } from './ProjectRow.tsx'

export type PageAction = 'share' | 'rename' | 'archive' | 'delete'

export function ProjectGroup({ id, portfolio, pages, pageCount, onOpen, onAction }: {
  id: string; portfolio?: Portfolio; pages: Project[]; pageCount: number
  onOpen: (id: string) => void; onAction: (action: PageAction, id: string) => void
}) {
  const name = portfolio?.name ?? pages[0].name
  const visibleCount = pages.length
  const titleId = 'project-group-' + id

  return <section className="project-group" aria-labelledby={titleId}>
    <header className="project-group-header">
      <span className="project-group-icon"><Folder size={18} strokeWidth={1.6} aria-hidden="true" /></span>
      <div className="project-group-identity">
        <h2 id={titleId}>{name}</h2>
        <p>{portfolio?.clientName || 'Client not set'}</p>
      </div>
      <p className="project-group-count">
        {visibleCount === pageCount ? pageCount : `${visibleCount} of ${pageCount}`} landing {pageCount === 1 ? 'page' : 'pages'}
      </p>
    </header>
    <table className="project-table" role="table" aria-label={'Landing pages for ' + name}>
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
