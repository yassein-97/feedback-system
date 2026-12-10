import { useRef, useState } from 'react'
import { Archive, ArchiveRestore, ArrowRight, Ellipsis, Globe2, LayoutTemplate, Link2, LockKeyhole, MessageCircle, PencilLine, Trash2 } from 'lucide-react'
import type { Project } from '../../../shared/review.ts'
import { ReviewStatusBadge } from '../review/ReviewStatusBadge.tsx'

const date = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

export function ProjectRow({ project, cancelled, onOpen, onShare, onRename, onArchive, onDelete }: {
  project: Project; cancelled: boolean;
  onOpen: () => void; onShare: () => void; onRename: () => void; onArchive: () => void; onDelete: () => void
}) {
  const menu = useRef<HTMLDetailsElement>(null)
  const menuButton = useRef<HTMLElement>(null)
  const [failedImage, setFailedImage] = useState('')
  const thumbnail = project.thumbnailUrl ?? (project.preview.id === 'demo' ? '/previews/demo/lounge.jpg' : '')
  const source = project.preview.sourceUrl ? new URL(project.preview.sourceUrl).hostname : project.preview.name

  function closeMenu() {
    if (menu.current) menu.current.open = false
  }

  function choose(action: () => void) {
    closeMenu()
    menuButton.current?.focus()
    action()
  }

  return <tr className="project-row" role="row">
    <th scope="row" role="rowheader">
      <button type="button" className="project-name" aria-label={'Open ' + project.name + ' review'} onClick={onOpen}>
        <span className="project-thumbnail">
          {thumbnail && thumbnail !== failedImage
            ? <img src={thumbnail} alt="" loading="lazy" decoding="async" onError={() => setFailedImage(thumbnail)} />
            : <LayoutTemplate size={18} strokeWidth={1.4} aria-hidden="true" />}
        </span>
        <span className="project-identity">
          <strong>{project.name}</strong>
          <span className="project-source" title={source}><Globe2 size={12} aria-hidden="true" /><span>{source}</span></span>
        </span>
      </button>
    </th>
    <td className="project-status-cell" role="cell">{cancelled ? 'Cancelled' : project.archivedAt ? 'Archived' : !project.activeVersionId ? 'Draft'
      : <ReviewStatusBadge status={project.workflow.status} />}</td>
    <td className="project-sharing-cell" role="cell">
        <span className={'link-state' + (project.activeShare ? ' link-active' : '')}>
          {project.activeShare ? <Link2 size={13} aria-hidden="true" /> : <LockKeyhole size={12} aria-hidden="true" />}
          {project.activeShare ? 'Link active' : 'Private'}
        </span>
    </td>
    <td className="project-comments-cell" role="cell"><span className="project-comment-count">
      <MessageCircle size={14} aria-hidden="true" />{project.openCommentCount}
    </span></td>
    <td className="project-date-cell" role="cell"><time dateTime={project.createdAt}>{date.format(new Date(project.createdAt))}</time></td>
    <td className="project-actions-cell" role="cell">
      <div className="project-row-actions">
        <button type="button" className="button button-small project-share" onClick={onShare} aria-label={'Share ' + project.name}
          disabled={cancelled || Boolean(project.archivedAt)}>
          <Link2 size={15} aria-hidden="true" /><span>Share</span>
        </button>
        <button type="button" className="button button-small button-primary project-open" onClick={onOpen}
          aria-label={'Open Page for ' + project.name}>
          <span>Open Page</span><ArrowRight size={15} aria-hidden="true" />
        </button>
        {!cancelled && <details ref={menu} className="project-menu"
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) closeMenu() }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && menu.current?.open) {
              event.preventDefault()
              closeMenu()
              menuButton.current?.focus()
            }
          }}>
          <summary ref={menuButton} className="icon-button" aria-label={'Project actions for ' + project.name}>
            <Ellipsis size={18} aria-hidden="true" />
          </summary>
          <div className="project-menu-options">
            {!project.archivedAt && <button type="button" onClick={() => choose(onRename)}>
              <PencilLine size={15} aria-hidden="true" />Rename landing page</button>}
            <button type="button" className="button-danger" onClick={() => choose(onDelete)}>
              <Trash2 size={15} aria-hidden="true" />Delete Page</button>
            <button type="button" onClick={() => choose(onArchive)}>
              {project.archivedAt ? <ArchiveRestore size={15} aria-hidden="true" /> : <Archive size={15} aria-hidden="true" />}
              {project.archivedAt ? 'Restore page' : 'Archive page'}</button>
          </div>
        </details>}
      </div>
    </td>
  </tr>
}

