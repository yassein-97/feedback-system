import { useMemo, useState } from 'react'
import type { Project } from '../../../../shared/review.ts'
import { reviewStatuses } from '../../../../shared/workflow.ts'
import type { ReviewStatus } from '../../../../shared/workflow.ts'
import type { WorkspaceProjects } from './useWorkspaceProjects.ts'

export type ProjectStatusFilter = 'all' | ReviewStatus
export const projectStatuses = { all: 'All landing pages', ...reviewStatuses } as const

const defaultFilters = {
  portfolioId: '',
  search: '',
  status: 'all' as ProjectStatusFilter,
  archive: 'active',
  sharing: 'all',
}

function selectProjects(workspace: WorkspaceProjects | undefined, filters: typeof defaultFilters) {
  const projects = workspace?.projects ?? []
  const portfolios = workspace?.portfolios ?? []
  const portfolioById = new Map(portfolios.map((portfolio) => [portfolio.id, portfolio]))
  const portfolio = portfolioById.get(filters.portfolioId)
  const groups = new Map<string, Project[]>()
  const pageCountByPortfolio = new Map<string, number>()
  const counts = { all: 0, awaiting_review: 0, changes_requested: 0, approved: 0 }
  let reviewable = 0
  let approved = 0
  let visible = 0
  const term = filters.search.trim().toLowerCase()

  for (const page of projects) {
    pageCountByPortfolio.set(page.portfolioId, (pageCountByPortfolio.get(page.portfolioId) ?? 0) + 1)
    if (filters.portfolioId && page.portfolioId !== filters.portfolioId) continue
    const group = portfolioById.get(page.portfolioId)
    const archived = Boolean(page.archivedAt || group?.cancelledAt)
    if (portfolio && !archived && page.activeVersionId) {
      reviewable += 1
      if (page.workflow.status === 'approved') approved += 1
    }
    if (filters.archive !== 'all' && archived !== (filters.archive === 'archived')) continue
    counts.all += 1
    if (page.activeVersionId) counts[page.workflow.status] += 1
    if (filters.status !== 'all' && (!page.activeVersionId || page.workflow.status !== filters.status)) continue
    if (filters.sharing !== 'all' && page.activeShare !== (filters.sharing === 'shared')) continue
    const searchable = [page.name, page.preview.name, page.preview.sourceUrl, group?.name, group?.clientName]
    if (term && !searchable.some((value) => value?.toLowerCase().includes(term))) continue
    const pages = groups.get(page.portfolioId)
    if (pages) pages.push(page)
    else groups.set(page.portfolioId, [page])
    visible += 1
  }

  const hasPages = portfolio ? pageCountByPortfolio.has(portfolio.id) : projects.length > 0
  return { portfolios, portfolio, portfolioById, groups, pageCountByPortfolio, counts, reviewable, approved, visible, hasPages }
}

export function useProjectLibrary(workspace: WorkspaceProjects | undefined) {
  const [filters, setFilters] = useState(defaultFilters)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const results = useMemo(() => selectProjects(workspace, filters), [workspace, filters])
  const activeFilterCount = Number(filters.status !== 'all') + Number(filters.archive !== 'active') + Number(filters.sharing !== 'all')

  function setFilter<K extends keyof typeof defaultFilters>(key: K, value: (typeof defaultFilters)[K]) {
    setFilters((current) => ({ ...current, [key]: value }))
  }

  function selectPortfolio(id: string) {
    const archive = results.portfolioById.get(id)?.cancelledAt ? 'archived' : 'active'
    setFilters((current) => ({ ...current, portfolioId: id, archive }))
  }

  function showActivePages(portfolioId = '') {
    setFilters({ ...defaultFilters, portfolioId })
  }

  return {
    ...results, filters, activeFilterCount, filtersOpen, setFilter, selectPortfolio, showActivePages,
    toggleFilters: () => setFiltersOpen((open) => !open),
  }
}
