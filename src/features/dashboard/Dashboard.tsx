import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BarChart3, Check, FolderOpen, Link2, LogOut, Plus, SearchX, Settings2, SlidersHorizontal } from 'lucide-react'
import type { Project } from '../../../shared/review.ts'
import type { Portfolio } from '../../../shared/portfolio.ts'
import { reviewStatuses } from '../../../shared/workflow.ts'
import type { ReviewStatus } from '../../../shared/workflow.ts'
import { errorMessage, request, RequestError } from '../../api.ts'
import { DeleteDialog } from '../../Dialog.tsx'
import { Avatar, Notice, SearchField } from '../../ui.tsx'
import { ShareDialog } from '../sharing/ShareDialog.tsx'
import { ClientProjectsDialog } from '../sharing/ClientProjectsDialog.tsx'
import { ProjectGroup } from './ProjectGroup.tsx'
import type { PageAction } from './ProjectGroup.tsx'
import { ProjectDialog } from './ProjectDialog.tsx'
import { NotificationBell } from './NotificationBell.tsx'
import { WorkspaceAnalytics } from './WorkspaceAnalytics.tsx'
import { PageActionDialog, PortfolioSettingsDialog } from './PortfolioDialogs.tsx'
import type { OpenReview } from './ActivityList.tsx'
import { useVisiblePolling } from '../../useVisiblePolling.ts'
import './dashboard.css'
import './dashboard-mobile.css'

type Workspace = { projects: Project[]; importOrigins: string[] | null; portfolios: Portfolio[] }
type ProjectModal = { kind: 'create'; portfolioId?: string } | { kind: PageAction; id: string }
type PortfolioModal = { kind: 'client-projects' } | { kind: 'share' | 'settings' | 'cancel'; id: string }
type ProjectFilter = 'all' | ReviewStatus

const filters = { all: 'All landing pages', ...reviewStatuses } as const
const portfolioTokenKey = (id: string) => 'portfolio:' + id

export function Dashboard({ owner, onOpen, onSignOut, tokens, setToken, analytics, onNavigate }: {
  owner: { name: string }; onOpen: OpenReview; onSignOut: () => void
  analytics: boolean; onNavigate: (path: string) => void
  tokens: Record<string, string>; setToken: (id: string, token?: string) => void
}) {
  const [workspace, setWorkspace] = useState<Workspace>()
  const [failure, setFailure] = useState('')
  const [retry, setRetry] = useState(0)
  const [modal, setModal] = useState<ProjectModal | null>(null)
  const [portfolioModal, setPortfolioModal] = useState<PortfolioModal | null>(null)
  const [portfolioFilter, setPortfolioFilter] = useState('')
  const [archiveFilter, setArchiveFilter] = useState('active')
  const [signingOut, setSigningOut] = useState(false)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<ProjectFilter>('all')
  const [sharingFilter, setSharingFilter] = useState('all')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [notification, setNotification] = useState('')
  const revision = useRef(0)
  const projectSelect = useRef<HTMLSelectElement>(null)
  const focusProjectAfterDelete = useRef(false)
  const selected = modal && modal.kind !== 'create'
    ? workspace?.projects.find((project) => project.id === modal.id)
    : undefined
  const projects = workspace?.projects ?? []
  const portfolios = workspace?.portfolios ?? []
  const portfolioById = new Map(portfolios.map((portfolio) => [portfolio.id, portfolio]))
  const portfolio = portfolioById.get(portfolioFilter)
  const modalPortfolio = portfolioModal && portfolioModal.kind !== 'client-projects'
    ? portfolioById.get(portfolioModal.id)
    : undefined
  const reviewable = portfolio && !portfolio.cancelledAt
    ? projects.filter((page) => page.portfolioId === portfolio.id && !page.archivedAt && page.activeVersionId) : []
  const eligible = projects.filter((project) => {
    const archived = Boolean(project.archivedAt || portfolioById.get(project.portfolioId)?.cancelledAt)
    return (archiveFilter === 'all' || archived === (archiveFilter === 'archived'))
      && (!portfolioFilter || project.portfolioId === portfolioFilter)
  })
  const counts = { all: eligible.length, awaiting_review: 0, changes_requested: 0, approved: 0 }
  for (const project of eligible) if (project.activeVersionId) counts[project.workflow.status] += 1
  const activeFilterCount = Number(filter !== 'all') + Number(archiveFilter !== 'active') + Number(sharingFilter !== 'all')
  const term = search.trim().toLowerCase()
  const shown = eligible.filter((project) => {
    const matchesStatus = filter === 'all' || (project.activeVersionId && project.workflow.status === filter)
    const matchesSharing = sharingFilter === 'all' || project.activeShare === (sharingFilter === 'shared')
    const portfolio = portfolioById.get(project.portfolioId)
    const searchable = [project.name, project.preview.name, project.preview.sourceUrl, portfolio?.name, portfolio?.clientName]
    return matchesStatus && matchesSharing && searchable.some((value) => value?.toLowerCase().includes(term))
  })
  const pageCountByPortfolio = new Map<string, number>()
  for (const page of projects) pageCountByPortfolio.set(page.portfolioId, (pageCountByPortfolio.get(page.portfolioId) ?? 0) + 1)
  const hasPages = portfolio ? pageCountByPortfolio.has(portfolio.id) : projects.length > 0
  const groups = new Map<string, Project[]>()
  for (const page of shown) {
    const pages = groups.get(page.portfolioId)
    if (pages) pages.push(page)
    else groups.set(page.portfolioId, [page])
  }

  const load = useCallback(async (signal: AbortSignal) => {
    if (analytics) return
    const version = revision.current
    try {
      const [data, { portfolios }] = await Promise.all([
        request<Omit<Workspace, 'portfolios'>>('/projects', { signal }),
        request<{ portfolios: Portfolio[] }>('/portfolios', { signal }),
      ])
      if (!signal.aborted && version === revision.current) { setWorkspace({ ...data, portfolios }); setFailure('') }
    } catch (error) {
      if (signal.aborted || version !== revision.current) return
      if (error instanceof RequestError && (error.status === 401 || error.status === 403)) onSignOut()
      else setFailure(errorMessage(error))
    }
  }, [analytics, onSignOut])
  useVisiblePolling(load, 5000, retry)

  useLayoutEffect(() => {
    if (modal || !focusProjectAfterDelete.current) return
    focusProjectAfterDelete.current = false
    projectSelect.current?.focus({ preventScroll: true })
  }, [modal])

  useEffect(() => {
    if (!notification) return
    const timer = window.setTimeout(() => setNotification(''), 4800)
    return () => window.clearTimeout(timer)
  }, [notification])

  function closeModal() { setModal(null) }

  async function signOut() {
    setSigningOut(true)
    try {
      await request('/session', { method: 'DELETE' })
      onSignOut()
    } catch (error) {
      setFailure(errorMessage(error))
      setSigningOut(false)
    }
  }

  function updateShare(id: string, token?: string) {
    revision.current += 1
    setToken(id, token)
    setWorkspace((data) => data && ({
      ...data, projects: data.projects.map((project) => project.id === id
        ? { ...project, activeShare: Boolean(token) } : project),
    }))
  }

  function showActivePages(portfolioId: string) {
    setFilter('all')
    setSharingFilter('all')
    setSearch('')
    setArchiveFilter('active')
    setPortfolioFilter(portfolioId)
  }

  function saveProject(project: Project) {
    revision.current += 1
    const added = modal?.kind === 'create'
    setWorkspace((data) => data && ({ ...data, projects: added
      ? [project, ...data.projects.filter(({ id }) => id !== project.id)]
      : data.projects.map((item) => item.id === project.id ? project : item),
    }))
    if (added) showActivePages(project.portfolioId)
    setNotification(added ? 'Landing page added.' : 'Landing page renamed.')
    closeModal()
  }

  function createPortfolio(portfolio: Portfolio, pages: Project[]) {
    revision.current += 1
    const pageIds = new Set(pages.map(({ id }) => id))
    setWorkspace((data) => data && ({ ...data,
      projects: [...pages, ...data.projects.filter(({ id }) => !pageIds.has(id))],
      portfolios: [portfolio, ...data.portfolios.filter(({ id }) => id !== portfolio.id)],
    }))
    showActivePages('')
    closeModal()
    setPortfolioModal({ kind: 'share', id: portfolio.id })
  }

  function savePortfolio(portfolio: Portfolio) {
    revision.current += 1
    setWorkspace((data) => data && ({ ...data,
      portfolios: data.portfolios.map((item) => item.id === portfolio.id ? portfolio : item) }))
  }

  async function setArchived(page: Project, reason: string) {
    const archived = !page.archivedAt
    const { project } = await request<{ project: Project }>('/projects/' + page.id + '/archive', {
      method: 'PATCH', body: { archived, reason },
    })
    revision.current += 1
    if (archived) setToken(page.id)
    setWorkspace((data) => data && ({ ...data, projects: data.projects.map((item) => item.id === page.id ? project : item) }))
    setNotification(archived ? 'Landing page archived.' : 'Landing page restored.')
  }

  async function deletePage(page: Project) {
    await request('/projects/' + page.id + '/page', { method: 'DELETE' })
    revision.current += 1
    focusProjectAfterDelete.current = true
    setToken(page.id)
    setWorkspace((data) => data && ({ ...data, projects: data.projects.filter((project) => project.id !== page.id) }))
    setNotification('Landing page deleted.')
  }

  async function cancel(portfolio: Portfolio, reason: string) {
    const result = await request<{ portfolio: Portfolio }>('/portfolios/' + portfolio.id + '/cancel', { method: 'POST', body: { reason } })
    savePortfolio(result.portfolio)
    setToken(portfolioTokenKey(portfolio.id))
    for (const page of projects) if (page.portfolioId === portfolio.id) setToken(page.id)
    setArchiveFilter('archived')
    setRetry((attempt) => attempt + 1)
    setNotification('Project cancelled. Client links have been revoked.')
  }

  return <div className={analytics ? 'dashboard' : 'dashboard dashboard-projects'}>
    <aside className="workspace-sidebar">
      <img className="workspace-logo" src="/crm-rail-logo.svg" alt="Results Matter" width={28} height={28} />
      <nav className="workspace-nav" aria-label="Workspace">
        <button type="button" aria-current={analytics ? undefined : 'page'} title="Projects" onClick={() => onNavigate('/')}>
          <FolderOpen size={22} aria-hidden="true" /><span>Projects</span>
        </button>
        <button type="button" aria-current={analytics ? 'page' : undefined} title="Analytics" onClick={() => onNavigate('/analytics')}>
          <BarChart3 size={22} aria-hidden="true" /><span>Analytics</span>
        </button>
      </nav>
    </aside>
    <div className="workspace-content">
      <header className="dashboard-bar">
        <span className="workspace-title">RMC Design Feedback</span>
        {!analytics && <SearchField label="Search projects" value={search} onChange={setSearch} />}
        <div className="account">
          <Avatar name={owner.name} owner /><span>{owner.name}</span>
          <NotificationBell onOpenReview={onOpen} />
          <button className="icon-button account-signout" aria-label="Sign out" data-tooltip="Sign out"
            onClick={signOut} disabled={signingOut}>
            <LogOut size={17} aria-hidden="true" />
          </button>
        </div>
      </header>
      <main className="dashboard-body">
      {analytics ? <WorkspaceAnalytics onOpen={onOpen} /> : <>
      <section className="dashboard-heading">
        <div>
          <h1>Projects</h1>
          <p>Share landing pages and take client feedback through to resolution.</p>
        </div>
        <div className="project-toolbar-actions">
          {portfolios.length >= 2 && <button className="button" onClick={() => setPortfolioModal({ kind: 'client-projects' })}>
            <Link2 size={16} aria-hidden="true" />Share multiple projects</button>}
          <button className="button button-primary dashboard-create" onClick={() => setModal({ kind: 'create' })} disabled={!workspace}>
            <Plus size={18} aria-hidden="true" />New project
          </button>
        </div>
      </section>

      {failure && <div className="dashboard-failure"><Notice message={failure} />
        {!workspace && <button className="button" onClick={() => { setFailure(''); setRetry(retry + 1) }}>Try again</button>}
      </div>}
      {!workspace && !failure && <div className="dashboard-loading" role="status">
        <p>Loading projects…</p>
        <div className="loading-tiles" aria-hidden="true"><span /><span /><span /></div>
      </div>}

      {workspace && <section className="project-section" aria-label="Project library">
        {(portfolios.length > 0 || projects.length > 0) && <div className="project-library-controls">
          <div className="project-portfolio-bar">
            <label>Project<select ref={projectSelect} aria-label="Project" value={portfolioFilter} onChange={(event) => {
              setPortfolioFilter(event.target.value)
              setArchiveFilter(portfolioById.get(event.target.value)?.cancelledAt ? 'archived' : 'active')
            }}>
              <option value="">All projects</option>
              {portfolios.map(({ id, name, cancelledAt }) => <option key={id} value={id}>{name}{cancelledAt ? ' (cancelled)' : ''}</option>)}
            </select></label>
            <button className="button project-filter-toggle" type="button" aria-expanded={filtersOpen}
              aria-controls="project-filter-options" onClick={() => setFiltersOpen((open) => !open)}
              aria-label={activeFilterCount ? `Filters, ${activeFilterCount} active` : undefined}>
              <SlidersHorizontal size={16} aria-hidden="true" />Filters
              {activeFilterCount > 0 && <span className="filter-count" aria-hidden="true">{activeFilterCount}</span>}
            </button>
            {portfolio && !portfolio.cancelledAt && <div className="project-toolbar-actions">
              <button className="button button-small" type="button"
                onClick={() => setModal({ kind: 'create', portfolioId: portfolio.id })}>
                <Plus size={16} aria-hidden="true" />Add landing page</button>
              <button className="button button-small" type="button" onClick={() => setPortfolioModal({ kind: 'share', id: portfolio.id })}>
                <Link2 size={16} aria-hidden="true" />Share project</button>
              <button className="button button-small" type="button" onClick={() => setPortfolioModal({ kind: 'settings', id: portfolio.id })}>
                <Settings2 size={16} aria-hidden="true" />Project settings</button>
              <button className="button button-small button-danger" type="button"
                onClick={() => setPortfolioModal({ kind: 'cancel', id: portfolio.id })}>Cancel project</button>
            </div>}
            {portfolio && !portfolio.cancelledAt && <p className="project-progress">
              {reviewable.filter((page) => page.workflow.status === 'approved').length} of {reviewable.length} approved
            </p>}
            {portfolio?.cancelledAt && <p role="status">Project cancelled</p>}
          </div>
          <div className="project-toolbar">
            <div className="project-filter-options" id="project-filter-options" data-open={filtersOpen}>
              <div className="project-filters" role="group" aria-label="Filter projects by review status">
                {(Object.keys(filters) as ProjectFilter[]).map((value) => <button key={value} type="button" aria-pressed={filter === value}
                  onClick={() => setFilter(value)}>{filters[value]}
                  <span className="filter-count">{counts[value]}</span>
                </button>)}
              </div>
              <div className="project-toolbar-actions">
                <select aria-label="Filter landing pages by archive status" value={archiveFilter}
                  onChange={(event) => setArchiveFilter(event.target.value)}>
                  <option value="active">Active pages</option><option value="archived">Archived or cancelled</option><option value="all">All pages</option>
                </select>
                <select aria-label="Filter projects by sharing" value={sharingFilter} onChange={(event) => setSharingFilter(event.target.value)}>
                  <option value="all">Any sharing status</option><option value="shared">Shared</option><option value="private">Private</option>
                </select>
              </div>
            </div>
            <span className="project-count">{shown.length} {shown.length === 1 ? 'page' : 'pages'}</span>
          </div>
        </div>}
        {groups.size > 0
          ? <div className="project-groups">
            {[...groups].map(([id, pages]) => <ProjectGroup key={id} id={id} pages={pages}
              portfolio={portfolioById.get(id)} pageCount={pageCountByPortfolio.get(id) ?? pages.length}
              onOpen={onOpen} onAction={(kind, id) => setModal({ kind, id })} />)}
          </div>
          : <div className="dashboard-empty">
            <div className="empty-project-graphic">{hasPages
              ? <SearchX size={26} aria-hidden="true" />
              : <FolderOpen size={28} aria-hidden="true" />}</div>
            <h2>{hasPages ? 'No matching projects' : portfolios.length ? 'No landing pages yet' : 'No projects yet'}</h2>
            {hasPages ? <p>Try a different search or sharing filter.</p>
              : !portfolio?.cancelledAt && <p>Add a landing page to start collecting client feedback.</p>}
            {hasPages
              ? <button className="button" onClick={() => {
                setSearch(''); setFilter('all'); setSharingFilter('all'); setPortfolioFilter(''); setArchiveFilter('active')
              }}>Reset filters</button>
              : !portfolio && <button className="button button-primary" onClick={() => setModal({ kind: 'create' })}>
                <Plus size={16} aria-hidden="true" />Create a project
              </button>}
          </div>}
      </section>}
      </>}
      </main>
    </div>
    <div className="workspace-toast-region" role="status">
      {notification && <p className="workspace-toast"><Check size={17} aria-hidden="true" />{notification}</p>}
    </div>
    {workspace && (modal?.kind === 'create' || (modal?.kind === 'rename' && selected)) &&
      <ProjectDialog project={selected} portfolio={modal.kind === 'create' && modal.portfolioId ? portfolioById.get(modal.portfolioId) : undefined}
        importOrigins={workspace.importOrigins} onClose={closeModal} onSave={saveProject} onCreate={createPortfolio} />}
    {modal?.kind === 'share' && selected && <ShareDialog project={selected} token={tokens[selected.id]}
      onClose={closeModal} onUpdate={(token) => updateShare(selected.id, token)} />}
    {modal?.kind === 'archive' && selected && <PageActionDialog title={selected.archivedAt ? 'Restore landing page' : 'Archive landing page'}
      description={selected.archivedAt ? 'The page returns to active project progress and becomes available through the project link.'
        : 'Clients lose access to this page. Its history stays available to staff.'}
      action={selected.archivedAt ? 'Restore page' : 'Archive page'} destructive={!selected.archivedAt}
      onClose={closeModal} onSubmit={(reason) => setArchived(selected, reason)} />}
    {modal?.kind === 'delete' && selected && <DeleteDialog title="Delete Page"
      description={`“${selected.name}” will be permanently removed from this project. Links to this page’s review will stop working.`}
      action="Delete Page" onClose={closeModal} onDelete={() => deletePage(selected)} />}
    {modalPortfolio && portfolioModal?.kind === 'share' && <ShareDialog scope="portfolio" project={modalPortfolio}
      token={tokens[portfolioTokenKey(modalPortfolio.id)]} onClose={() => setPortfolioModal(null)}
      onUpdate={(token) => {
        setToken(portfolioTokenKey(modalPortfolio.id), token)
        savePortfolio({ ...modalPortfolio, activeShare: Boolean(token) })
      }} />}
    {portfolioModal?.kind === 'client-projects' && <ClientProjectsDialog portfolios={portfolios} onClose={() => setPortfolioModal(null)} />}
    {modalPortfolio && portfolioModal?.kind === 'settings' && <PortfolioSettingsDialog portfolio={modalPortfolio}
      onClose={() => setPortfolioModal(null)} onSave={savePortfolio} />}
    {modalPortfolio && portfolioModal?.kind === 'cancel' && <PageActionDialog title="Cancel project"
      description="Cancel all landing page reviews in this project and revoke their client links. Staff can still read the review history."
      action="Cancel project" destructive onClose={() => setPortfolioModal(null)} onSubmit={(reason) => cancel(modalPortfolio, reason)} />}
  </div>
}

