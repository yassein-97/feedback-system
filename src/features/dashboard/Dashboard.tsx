import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import type { Portfolio } from '../../../shared/portfolio.ts'
import type { Project } from '../../../shared/review.ts'
import { errorMessage, request } from '../../shared/api/client.ts'
import type { OpenReview } from './ActivityList.tsx'
import { ProjectLibrary } from './projects/ProjectLibrary.tsx'
import { WorkspaceHeader, WorkspaceSidebar } from './WorkspaceNavigation.tsx'
import { LandingPageDialog, ProjectGroupDialog } from './projects/WorkspaceProjectDialogs.tsx'
import { portfolioTokenKey } from './projects/project-actions.ts'
import type { PortfolioModal, ProjectModal } from './projects/project-actions.ts'
import { useProjectLibrary } from './projects/useProjectLibrary.ts'
import { useWorkspaceProjects } from './projects/useWorkspaceProjects.ts'
import './dashboard.css'
import './dashboard-mobile.css'

const WorkspaceAnalytics = lazy(() => import('./analytics/WorkspaceAnalytics.tsx').then(({ WorkspaceAnalytics }) => ({ default: WorkspaceAnalytics })))

export function Dashboard({ owner, onOpen, onSignOut, tokens, setToken, analytics, onNavigate }: {
  owner: { name: string }; onOpen: OpenReview; onSignOut: () => void
  analytics: boolean; onNavigate: (path: string) => void
  tokens: Record<string, string>; setToken: (id: string, token?: string) => void
}) {
  const { workspace, failure, setFailure, update, reload } = useWorkspaceProjects(!analytics, onSignOut)
  const library = useProjectLibrary(workspace)
  const [pageModal, setPageModal] = useState<ProjectModal | null>(null)
  const [projectModal, setProjectModal] = useState<PortfolioModal | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [notification, setNotification] = useState('')
  const projectSelect = useRef<HTMLSelectElement>(null)
  const focusProjectAfterDelete = useRef(false)

  useLayoutEffect(() => {
    if (pageModal || !focusProjectAfterDelete.current) return
    focusProjectAfterDelete.current = false
    projectSelect.current?.focus({ preventScroll: true })
  }, [pageModal])

  useEffect(() => {
    if (!notification) return
    const timer = window.setTimeout(() => setNotification(''), 4800)
    return () => window.clearTimeout(timer)
  }, [notification])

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

  function updatePage(project: Project) {
    update((data) => ({ ...data, projects: data.projects.map((item) => item.id === project.id ? project : item) }))
  }

  function updateShare(id: string, token?: string) {
    setToken(id, token)
    update((data) => ({ ...data, projects: data.projects.map((project) => project.id === id
      ? { ...project, activeShare: Boolean(token) } : project) }))
  }

  function savePage(project: Project) {
    if (pageModal?.kind === 'create') {
      update((data) => ({ ...data, projects: [project, ...data.projects.filter(({ id }) => id !== project.id)] }))
      library.showActivePages(project.portfolioId)
      setNotification('Landing page added.')
    } else {
      updatePage(project)
      setNotification('Landing page renamed.')
    }
    setPageModal(null)
  }

  function createProject(portfolio: Portfolio, pages: Project[]) {
    const pageIds = new Set(pages.map(({ id }) => id))
    update((data) => ({ ...data,
      projects: [...pages, ...data.projects.filter(({ id }) => !pageIds.has(id))],
      portfolios: [portfolio, ...data.portfolios.filter(({ id }) => id !== portfolio.id)],
    }))
    library.showActivePages()
    setPageModal(null)
    setProjectModal({ kind: 'share', id: portfolio.id })
  }

  function saveProject(portfolio: Portfolio) {
    update((data) => ({ ...data, portfolios: data.portfolios.map((item) => item.id === portfolio.id ? portfolio : item) }))
  }

  function updateProjectShare(portfolio: Portfolio, token?: string) {
    setToken(portfolioTokenKey(portfolio.id), token)
    saveProject({ ...portfolio, activeShare: Boolean(token) })
  }

  async function setArchived(page: Project, reason: string) {
    const archived = !page.archivedAt
    const { project } = await request<{ project: Project }>('/projects/' + page.id + '/archive', {
      method: 'PATCH', body: { archived, reason },
    })
    if (archived) setToken(page.id)
    updatePage(project)
    setNotification(archived ? 'Landing page archived.' : 'Landing page restored.')
  }

  async function deletePage(page: Project) {
    await request('/projects/' + page.id + '/page', { method: 'DELETE' })
    focusProjectAfterDelete.current = true
    setToken(page.id)
    update((data) => ({ ...data, projects: data.projects.filter((project) => project.id !== page.id) }))
    setNotification('Landing page deleted.')
  }

  async function cancelProject(portfolio: Portfolio, reason: string) {
    const result = await request<{ portfolio: Portfolio }>('/portfolios/' + portfolio.id + '/cancel', { method: 'POST', body: { reason } })
    saveProject(result.portfolio)
    setToken(portfolioTokenKey(portfolio.id))
    for (const page of workspace?.projects ?? []) if (page.portfolioId === portfolio.id) setToken(page.id)
    library.setFilter('archive', 'archived')
    reload()
    setNotification('Project cancelled. Client links have been revoked.')
  }

  return <div className={`dashboard grid min-h-svh grid-cols-[56px_minmax(0,1fr)] ${analytics ? '' : 'dashboard-projects'}`}>
    <WorkspaceSidebar analytics={analytics} onNavigate={onNavigate} />
    <div className="min-w-0">
      <WorkspaceHeader ownerName={owner.name} search={library.filters.search}
        onSearch={analytics ? undefined : (value) => library.setFilter('search', value)}
        signingOut={signingOut} onOpen={onOpen} onSignOut={signOut} />
      <main className="dashboard-body px-[clamp(12px,2vw,24px)] pb-[40px] pt-[16px]">
        {analytics ? <Suspense fallback={<p className="pt-[16px] text-muted" role="status">Loading analytics…</p>}>
          <WorkspaceAnalytics onOpen={onOpen} />
        </Suspense> : <ProjectLibrary library={library} ready={Boolean(workspace)} failure={failure} onRetry={reload}
          projectSelect={projectSelect} onOpen={onOpen} onPageAction={setPageModal} onProjectAction={setProjectModal} />}
      </main>
    </div>
    <div className="workspace-toast-region fixed bottom-[20px] right-[20px] z-[6]" role="status">
      {notification && <p className="workspace-toast flex items-center gap-[8px] rounded-panel border border-[#bbf7d0] bg-[var(--secondary-soft)] px-[13px] py-[9px] text-[13px] font-semibold text-[var(--success)] shadow-float [animation:rmc-appear_.18s_ease-out_both]">
        <Check size={17} aria-hidden="true" />{notification}
      </p>}
    </div>
    {workspace && pageModal && <LandingPageDialog modal={pageModal} workspace={workspace} tokens={tokens}
      onClose={() => setPageModal(null)} onSave={savePage} onCreate={createProject}
      onShare={updateShare} onArchive={setArchived} onDelete={deletePage} />}
    {projectModal && <ProjectGroupDialog modal={projectModal} portfolios={library.portfolios} tokens={tokens}
      onClose={() => setProjectModal(null)} onShare={updateProjectShare} onSave={saveProject} onCancel={cancelProject} />}
  </div>
}
