import { useEffect, useId, useRef, useState } from 'react'
import { ArrowUpRight, ChevronDown, Folder, LayoutTemplate, MessageSquare } from 'lucide-react'
import type { PortfolioPage, PortfolioReview } from '../../../shared/portfolio.ts'
import { errorMessage, request, requestBlob, RequestError } from '../../api.ts'
import { Brand, Notice } from '../../ui.tsx'
import { ReviewStatusBadge } from '../review/ReviewStatusBadge.tsx'
import { ReviewAccessForm } from '../sharing/ReviewAccessForm.tsx'
import './portfolio.css'

type ClientProject = PortfolioReview & { id: string }

const canvasDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const fullDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })

function ProjectThumbnail({ path, token }: { path?: string; token: string }) {
  const [image, setImage] = useState('')
  const thumbnail = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const element = thumbnail.current
    if (!path || !element) return
    const controller = new AbortController()
    let url: string | undefined
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      requestBlob(path, { token, signal: controller.signal }).then((blob) => {
        if (controller.signal.aborted) return
        url = URL.createObjectURL(blob)
        setImage(url)
      }).catch(() => { /* The placeholder remains when a thumbnail is unavailable. */ })
    }, { rootMargin: '120px' })
    observer.observe(element)
    return () => {
      observer.disconnect()
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [path, token])

  return <span className="portfolio-thumbnail" ref={thumbnail}>
    {image ? <img alt="" src={image} decoding="async" onError={() => setImage('')} />
      : <LayoutTemplate size={19} strokeWidth={1.5} aria-hidden="true" />}
  </span>
}

function CanvasCard({ page, projectId, businessName, token, bundled }: {
  page: PortfolioPage; projectId: string; businessName: string; token: string; bundled: boolean
}) {
  const metadataId = useId()
  const businessId = useId()
  const query = new URLSearchParams({ project: projectId })
  if (bundled) query.set('from', 'client-projects')
  const path = '/review/' + page.id + '?' + query.toString() + '#' + token
  const Heading = bundled ? 'h3' : 'h2'
  const showBusiness = businessName && !page.name.toLowerCase().includes(businessName.toLowerCase())
  const date = new Date(page.createdAt)

  return <li className="portfolio-canvas">
    <a className="portfolio-canvas-link" href={path} aria-label={'Open review for ' + page.name}
      aria-describedby={showBusiness ? `${businessId} ${metadataId}` : metadataId}>
      <span className="portfolio-canvas-preview">
        <ProjectThumbnail token={token} path={page.hasThumbnail ? `/portfolios/${projectId}/review/${page.id}/thumbnail` : undefined} />
        <span className="portfolio-canvas-overlay">
          <span className="portfolio-canvas-context">
            <span className="portfolio-canvas-version" title={page.versionName ?? undefined}>
              {page.versionNumber === null ? 'No version' : 'Version ' + page.versionNumber}
              {page.versionName && <span className="portfolio-canvas-version-name">{page.versionName}</span>}
            </span>
            <ReviewStatusBadge status={page.reviewStatus} />
          </span>
          <span className="button button-primary portfolio-canvas-action" aria-hidden="true">
            Open review <ArrowUpRight size={17} />
          </span>
          {page.pathLabel && <span className="portfolio-canvas-path" title={page.pathLabel}>{page.pathLabel}</span>}
        </span>
      </span>
      <Heading className="portfolio-canvas-title">
        {page.name}{showBusiness && <> <span aria-hidden="true">|</span> <span id={businessId}>{businessName}</span></>}
      </Heading>
      <p className="portfolio-canvas-meta" id={metadataId}>
        <time dateTime={page.createdAt} title={fullDate.format(date)}>{canvasDate.format(date)}</time>
        <span aria-hidden="true">·</span>
        <span className="portfolio-comment-count" title={`${page.commentCount} total ${page.commentCount === 1 ? 'comment' : 'comments'}`}>
          <MessageSquare size={15} aria-hidden="true" /> {page.commentCount}
          <span className="portfolio-visually-hidden"> total {page.commentCount === 1 ? 'comment' : 'comments'}</span>
        </span>
      </p>
    </a>
  </li>
}

function ProjectSection({ project, token, bundled }: { project: ClientProject; token: string; bundled: boolean }) {
  const heading = 'portal-project-' + project.id
  const Heading = bundled ? 'h2' : 'h1'
  const unit = project.pages.length === 1 ? 'page' : 'pages'

  return <section className="portfolio-project" aria-labelledby={heading}>
    <header className="portfolio-project-header">
      <span className="portfolio-project-icon"><Folder size={19} strokeWidth={1.6} aria-hidden="true" /></span>
      <div className="portfolio-project-title">
        <Heading id={heading}>{project.name}</Heading>
        <p>{project.pages.length} landing {unit}</p>
      </div>
      {project.pages.length > 0 && <div className="portfolio-project-progress">
        <span>{project.approvedPages} of {project.pages.length} {unit} approved</span>
        {project.deployedPages > 0 && <span>{project.deployedPages} {project.deployedPages === 1 ? 'page' : 'pages'} deployed</span>}
      </div>}
    </header>
    {project.pages.length ? <details className="portfolio-canvases" open>
      <summary><ChevronDown size={15} aria-hidden="true" /> Landing Pages ({project.pages.length})</summary>
      <ul className="portfolio-canvas-grid" role="list" aria-label={'Landing Pages for ' + project.name}>
        {project.pages.map((page) => <CanvasCard page={page} projectId={project.id}
          businessName={project.clientName?.trim() || project.name} token={token} bundled={bundled} key={page.id} />)}
      </ul>
    </details> : <p className="portfolio-empty">There are no landing pages ready for review.</p>}
  </section>
}

export function ProjectPortal({ projectId, token }: { projectId?: string; token: string }) {
  const [projects, setProjects] = useState<ClientProject[]>()
  const [failure, setFailure] = useState<{ message: string; status: number }>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const options = { token, signal: controller.signal }
    const load = projectId
      ? request<PortfolioReview>('/portfolios/' + projectId + '/review', options).then((project) => [{ ...project, id: projectId }])
      : request<{ projects: ClientProject[] }>('/client-projects/review', options).then((result) => result.projects)
    load.then((data) => {
      if (!controller.signal.aborted) { setProjects(data); setFailure(undefined) }
    }).catch((error) => {
      if (!controller.signal.aborted) {
        setFailure({ message: errorMessage(error), status: error instanceof RequestError ? error.status : 0 })
      }
    })
    return () => controller.abort()
  }, [projectId, token, retry])

  function reload() { setFailure(undefined); setRetry((attempt) => attempt + 1) }

  if (failure?.status === 423) return <ReviewAccessForm path={projectId ? '/portfolios/' + projectId + '/access' : '/client-projects/access'}
    token={token} onUnlocked={reload} />
  if (failure) return <main className="standalone"><Brand /><h1>Project review unavailable</h1><Notice message={failure.message} />
    {failure.status !== 404 && <button className="button" onClick={reload}>Try again</button>}
  </main>
  if (!projects) return <main className="standalone"><Brand />
    <p role="status">{projectId ? 'Loading project…' : 'Loading projects…'}</p>
  </main>

  const bundled = !projectId
  return <div className="project-portal">
    <header className="project-portal-header"><div><Brand /></div></header>
    <main className="project-portal-main">
      {bundled && <h1 className="portfolio-page-heading">Your projects</h1>}
      {projects.length ? <div className="portfolio-projects">
        {projects.map((project) => <ProjectSection project={project} token={token} bundled={bundled} key={project.id} />)}
      </div> : <p className="portfolio-empty">There are no projects ready for review.</p>}
    </main>
  </div>
}
