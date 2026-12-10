import { FolderOpen, Link2, Plus, SearchX, Settings2, SlidersHorizontal } from 'lucide-react'
import type { Ref } from 'react'
import { Notice } from '../../../shared/ui/index.ts'
import type { OpenReview } from '../ActivityList.tsx'
import { ProjectGroup } from './ProjectGroup.tsx'
import { projectStatuses } from './useProjectLibrary.ts'
import type { ProjectStatusFilter, useProjectLibrary } from './useProjectLibrary.ts'
import type { PortfolioModal, ProjectModal } from './project-actions.ts'

type Library = ReturnType<typeof useProjectLibrary>
type ProjectActions = {
  onPageAction: (modal: ProjectModal) => void
  onProjectAction: (modal: PortfolioModal) => void
}

function LibraryControls({ library, projectSelect, onPageAction, onProjectAction }: ProjectActions & {
  library: Library
  projectSelect: Ref<HTMLSelectElement>
}) {
  const { portfolio, portfolios, filters, activeFilterCount, filtersOpen, counts, visible } = library
  return <div className="project-library-controls contents">
    <div className="project-portfolio-bar mb-[10px] flex flex-wrap items-end gap-[10px] rounded-panel border border-line bg-white px-[16px] py-[12px] shadow-card">
      <label className="max-w-full min-w-[min(100%,210px)]">Project
        <select ref={projectSelect} aria-label="Project" value={filters.portfolioId}
          onChange={(event) => library.selectPortfolio(event.target.value)}>
          <option value="">All projects</option>
          {portfolios.map(({ id, name, cancelledAt }) => <option key={id} value={id}>{name}{cancelledAt ? ' (cancelled)' : ''}</option>)}
        </select>
      </label>
      <button className="button project-filter-toggle" type="button" aria-expanded={filtersOpen}
        aria-controls="project-filter-options" onClick={library.toggleFilters}
        aria-label={activeFilterCount ? `Filters, ${activeFilterCount} active` : undefined}>
        <SlidersHorizontal size={16} aria-hidden="true" />Filters
        {activeFilterCount > 0 && <span className="filter-count" aria-hidden="true">{activeFilterCount}</span>}
      </button>
      {portfolio && !portfolio.cancelledAt && <>
        <div className="project-toolbar-actions flex flex-wrap items-center gap-[8px]">
          <button className="button button-small" type="button"
            onClick={() => onPageAction({ kind: 'create', portfolioId: portfolio.id })}>
            <Plus size={16} aria-hidden="true" />Add landing page
          </button>
          <button className="button button-small" type="button" onClick={() => onProjectAction({ kind: 'share', id: portfolio.id })}>
            <Link2 size={16} aria-hidden="true" />Share project
          </button>
          <button className="button button-small" type="button" onClick={() => onProjectAction({ kind: 'settings', id: portfolio.id })}>
            <Settings2 size={16} aria-hidden="true" />Project settings
          </button>
          <button className="button button-small button-danger" type="button"
            onClick={() => onProjectAction({ kind: 'cancel', id: portfolio.id })}>Cancel project</button>
        </div>
        <p className="self-center text-muted">{library.approved} of {library.reviewable} approved</p>
      </>}
      {portfolio?.cancelledAt && <p role="status">Project cancelled</p>}
    </div>
    <div className="project-toolbar mb-[12px] flex flex-wrap items-center gap-x-[13px] gap-y-[9px] rounded-panel border border-line bg-white px-[16px] py-[12px] shadow-card">
      <div className="project-filter-options contents" id="project-filter-options" data-open={filtersOpen}>
        <div className="project-filters flex flex-wrap gap-[4px] border-r border-line pr-[10px]" role="group" aria-label="Filter projects by review status">
          {(Object.keys(projectStatuses) as ProjectStatusFilter[]).map((status) =>
            <button key={status} type="button" aria-pressed={filters.status === status}
              className="inline-flex min-h-[34px] items-center gap-[5px] whitespace-nowrap rounded-control border border-line-strong bg-white px-[8px] py-[4px] text-[13px] font-semibold text-[#27272a] transition-colors hover:bg-surface-raised aria-pressed:border-[var(--selection-border)] aria-pressed:bg-[var(--selection-soft)] aria-pressed:text-[var(--selection)] aria-pressed:hover:bg-[var(--selection-hover)]"
              onClick={() => library.setFilter('status', status)}>
              {projectStatuses[status]}<span className="filter-count">{counts[status]}</span>
            </button>)}
        </div>
        <div className="project-toolbar-actions flex flex-wrap items-center gap-[8px]">
          <select aria-label="Filter landing pages by archive status" value={filters.archive}
            onChange={(event) => library.setFilter('archive', event.target.value)}>
            <option value="active">Active pages</option><option value="archived">Archived or cancelled</option><option value="all">All pages</option>
          </select>
          <select aria-label="Filter projects by sharing" value={filters.sharing}
            onChange={(event) => library.setFilter('sharing', event.target.value)}>
            <option value="all">Any sharing status</option><option value="shared">Shared</option><option value="private">Private</option>
          </select>
        </div>
      </div>
      <span className="project-count ml-auto text-[13px] whitespace-nowrap text-muted">{visible} {visible === 1 ? 'page' : 'pages'}</span>
    </div>
  </div>
}

function EmptyProjectLibrary({ library, onCreate }: { library: Library; onCreate: () => void }) {
  const { hasPages, portfolio, portfolios } = library
  return <div className="dashboard-empty rounded-panel border border-line bg-white px-[18px] py-[clamp(32px,5vw,56px)] text-center shadow-card">
    <div className="mx-auto mb-[10px] grid size-[48px] place-items-center rounded-panel bg-surface-raised text-muted">
      {hasPages ? <SearchX size={26} aria-hidden="true" /> : <FolderOpen size={28} aria-hidden="true" />}
    </div>
    <h2 className="text-[18px] font-[650] text-ink">{hasPages ? 'No matching projects' : portfolios.length ? 'No landing pages yet' : 'No projects yet'}</h2>
    {hasPages ? <p className="mb-[16px] mt-[5px] text-muted">Try a different search or sharing filter.</p>
      : !portfolio?.cancelledAt && <p className="mb-[16px] mt-[5px] text-muted">Add a landing page to start collecting client feedback.</p>}
    {hasPages ? <button className="button" onClick={() => library.showActivePages()}>Reset filters</button>
      : !portfolio && <button className="button button-primary" onClick={onCreate}><Plus size={16} aria-hidden="true" />Create a project</button>}
  </div>
}

export function ProjectLibrary({ library, ready, failure, onRetry, projectSelect, onOpen, onPageAction, onProjectAction }: ProjectActions & {
  library: Library
  ready: boolean
  failure: string
  onRetry: () => void
  projectSelect: Ref<HTMLSelectElement>
  onOpen: OpenReview
}) {
  const { portfolios, groups, pageCountByPortfolio, portfolioById } = library
  const onCreate = () => onPageAction({ kind: 'create' })

  return <>
    <section className="dashboard-heading flex items-center justify-between gap-[12px] rounded-panel border border-line bg-white px-[16px] py-[14px] shadow-toolbar">
      <div>
        <h1 className="text-[20px] font-[650] leading-[1.3] tracking-[-0.025em] text-ink">Projects</h1>
        <p className="mt-[4px] text-[13px] text-muted">Share landing pages and take client feedback through to resolution.</p>
      </div>
      <div className="project-toolbar-actions flex flex-wrap items-center gap-[8px]">
        {portfolios.length >= 2 && <button className="button" onClick={() => onProjectAction({ kind: 'client-projects' })}>
          <Link2 size={16} aria-hidden="true" />Share multiple projects
        </button>}
        <button className="button button-primary shrink-0" onClick={onCreate} disabled={!ready}>
          <Plus size={18} aria-hidden="true" />New project
        </button>
      </div>
    </section>
    {failure && <div className="dashboard-failure mt-[14px] flex flex-wrap items-center gap-[10px]">
      <Notice message={failure} />
      {!ready && <button className="button" onClick={onRetry}>Try again</button>}
    </div>}
    {!ready && !failure && <div className="pt-[16px] text-muted" role="status">
      <p>Loading projects…</p>
      <div className="mt-[9px] grid gap-[4px] *:min-h-[48px] *:rounded-panel *:bg-[#e9e9ea]" aria-hidden="true"><span /><span /><span /></div>
    </div>}
    {ready && <section className="project-section mt-[12px]" aria-label="Project library">
      {(portfolios.length > 0 || pageCountByPortfolio.size > 0) && <LibraryControls library={library}
        projectSelect={projectSelect} onPageAction={onPageAction} onProjectAction={onProjectAction} />}
      {groups.size ? <div className="grid gap-[12px]">
        {[...groups].map(([id, pages]) => <ProjectGroup key={id} id={id} pages={pages}
          portfolio={portfolioById.get(id)} pageCount={pageCountByPortfolio.get(id) ?? pages.length}
          onOpen={onOpen} onAction={(kind, id) => onPageAction({ kind, id })} />)}
      </div> : <EmptyProjectLibrary library={library} onCreate={onCreate} />}
    </section>}
  </>
}
