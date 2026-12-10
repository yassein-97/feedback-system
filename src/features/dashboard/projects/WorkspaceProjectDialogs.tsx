import type { Project } from '../../../../shared/review.ts'
import type { Portfolio } from '../../../../shared/portfolio.ts'
import { DeleteDialog } from '../../../shared/ui/Dialog.tsx'
import { ClientProjectsDialog } from '../../sharing/ClientProjectsDialog.tsx'
import { ShareDialog } from '../../sharing/ShareDialog.tsx'
import { ProjectDialog } from './ProjectDialog.tsx'
import { PageActionDialog, PortfolioSettingsDialog } from './PortfolioDialogs.tsx'
import { portfolioTokenKey } from './project-actions.ts'
import type { PortfolioModal, ProjectModal } from './project-actions.ts'
import type { WorkspaceProjects } from './useWorkspaceProjects.ts'

export function LandingPageDialog({ modal, workspace, tokens, onClose, onSave, onCreate, onShare, onArchive, onDelete }: {
  modal: ProjectModal
  workspace: WorkspaceProjects
  tokens: Record<string, string>
  onClose: () => void
  onSave: (project: Project) => void
  onCreate: (portfolio: Portfolio, pages: Project[]) => void
  onShare: (id: string, token?: string) => void
  onArchive: (project: Project, reason: string) => Promise<void>
  onDelete: (project: Project) => Promise<void>
}) {
  if (modal.kind === 'create') return <ProjectDialog
    portfolio={workspace.portfolios.find(({ id }) => id === modal.portfolioId)}
    importOrigins={workspace.importOrigins} onClose={onClose} onSave={onSave} onCreate={onCreate} />

  const page = workspace.projects.find(({ id }) => id === modal.id)
  if (!page) return null
  switch (modal.kind) {
    case 'rename':
      return <ProjectDialog project={page} importOrigins={workspace.importOrigins} onClose={onClose} onSave={onSave} onCreate={onCreate} />
    case 'share':
      return <ShareDialog project={page} token={tokens[page.id]} onClose={onClose} onUpdate={(token) => onShare(page.id, token)} />
    case 'archive':
      return <PageActionDialog title={page.archivedAt ? 'Restore landing page' : 'Archive landing page'}
        description={page.archivedAt ? 'The page returns to active project progress and becomes available through the project link.'
          : 'Clients lose access to this page. Its history stays available to staff.'}
        action={page.archivedAt ? 'Restore page' : 'Archive page'} destructive={!page.archivedAt}
        onClose={onClose} onSubmit={(reason) => onArchive(page, reason)} />
    case 'delete':
      return <DeleteDialog title="Delete Page"
        description={`“${page.name}” will be permanently removed from this project. Links to this page’s review will stop working.`}
        action="Delete Page" onClose={onClose} onDelete={() => onDelete(page)} />
  }
}

export function ProjectGroupDialog({ modal, portfolios, tokens, onClose, onSave, onShare, onCancel }: {
  modal: PortfolioModal
  portfolios: Portfolio[]
  tokens: Record<string, string>
  onClose: () => void
  onSave: (portfolio: Portfolio) => void
  onShare: (portfolio: Portfolio, token?: string) => void
  onCancel: (portfolio: Portfolio, reason: string) => Promise<void>
}) {
  if (modal.kind === 'client-projects') return <ClientProjectsDialog portfolios={portfolios} onClose={onClose} />

  const portfolio = portfolios.find(({ id }) => id === modal.id)
  if (!portfolio) return null
  switch (modal.kind) {
    case 'share':
      return <ShareDialog scope="portfolio" project={portfolio} token={tokens[portfolioTokenKey(portfolio.id)]}
        onClose={onClose} onUpdate={(token) => onShare(portfolio, token)} />
    case 'settings':
      return <PortfolioSettingsDialog portfolio={portfolio} onClose={onClose} onSave={onSave} />
    case 'cancel':
      return <PageActionDialog title="Cancel project"
        description="Cancel all landing page reviews in this project and revoke their client links. Staff can still read the review history."
        action="Cancel project" destructive onClose={onClose} onSubmit={(reason) => onCancel(portfolio, reason)} />
  }
}
