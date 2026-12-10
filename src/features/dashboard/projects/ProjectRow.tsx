import { ArrowRight, Globe2, Link2, LockKeyhole, MessageCircle } from 'lucide-react'
import type { Project } from '../../../../shared/review.ts'
import { ReviewStatusBadge } from '../../review/ReviewStatusBadge.tsx'
import { ProjectRowMenu } from './ProjectRowMenu.tsx'
import { ProjectRowThumbnail } from './ProjectRowThumbnail.tsx'

const date = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

export function ProjectRow({ project, cancelled, onOpen, onShare, onRename, onArchive, onDelete }: {
  project: Project; cancelled: boolean;
  onOpen: () => void; onShare: () => void; onRename: () => void; onArchive: () => void; onDelete: () => void
}) {
  const source = project.preview.sourceUrl ? new URL(project.preview.sourceUrl).hostname : project.preview.name

  return <tr className="project-row" role="row">
    <th scope="row" role="rowheader">
      <button type="button" className="project-name group flex max-w-full items-center gap-[10px] rounded-control border-0 bg-transparent p-0 text-left"
        aria-label={'Open ' + project.name + ' review'} onClick={onOpen}>
        <ProjectRowThumbnail src={project.thumbnailUrl} />
        <span className="project-identity min-w-0">
          <strong className="block text-[14px] font-semibold [overflow-wrap:anywhere] group-hover:underline group-hover:underline-offset-[3px]">{project.name}</strong>
          <span className="project-source flex items-center gap-[4px] text-[12px] text-muted" title={source}>
            <Globe2 size={12} aria-hidden="true" /><span className="min-w-0 truncate">{source}</span>
          </span>
        </span>
      </button>
    </th>
    <td className="project-status-cell" role="cell">{cancelled ? 'Cancelled' : project.archivedAt ? 'Archived' : !project.activeVersionId ? 'Draft'
      : <ReviewStatusBadge status={project.workflow.status} />}</td>
    <td className="project-sharing-cell" role="cell">
        <span className={`link-state inline-flex items-center gap-[4px] whitespace-nowrap text-[12px] ${project.activeShare ? 'text-[var(--success)]' : 'text-muted'}`}>
          {project.activeShare ? <Link2 size={13} aria-hidden="true" /> : <LockKeyhole size={12} aria-hidden="true" />}
          {project.activeShare ? 'Link active' : 'Private'}
        </span>
    </td>
    <td className="project-comments-cell" role="cell"><span className="inline-flex items-center gap-[4px] whitespace-nowrap text-[13px]">
      <MessageCircle size={14} className="text-muted" aria-hidden="true" />{project.openCommentCount}
    </span></td>
    <td className="project-date-cell" role="cell"><time className="whitespace-nowrap text-[12px] text-muted" dateTime={project.createdAt}>
      {date.format(new Date(project.createdAt))}
    </time></td>
    <td className="project-actions-cell" role="cell">
      <div className="project-row-actions flex items-center justify-end gap-[6px]">
        <button type="button" className="button button-small project-share" onClick={onShare} aria-label={'Share ' + project.name}
          disabled={cancelled || Boolean(project.archivedAt)}>
          <Link2 size={15} aria-hidden="true" /><span>Share</span>
        </button>
        <button type="button" className="button button-small button-primary project-open" onClick={onOpen}
          aria-label={'Open Page for ' + project.name}>
          <span>Open Page</span><ArrowRight size={15} aria-hidden="true" />
        </button>
        {!cancelled && <ProjectRowMenu name={project.name} archived={Boolean(project.archivedAt)}
          onRename={onRename} onArchive={onArchive} onDelete={onDelete} />}
      </div>
    </td>
  </tr>
}
