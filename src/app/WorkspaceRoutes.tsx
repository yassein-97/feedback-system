import { lazy, useState } from 'react'
import type { ReactNode } from 'react'
import { Route, Routes, useLocation, useNavigate, useParams } from 'react-router'
import { OwnerWorkspace } from './OwnerWorkspace.tsx'

const ProjectPortal = lazy(() => import('../features/portfolio/ProjectPortal.tsx').then(({ ProjectPortal }) => ({ default: ProjectPortal })))
const ReviewScreen = lazy(() => import('../features/review/ReviewScreen.tsx').then(({ ReviewScreen }) => ({ default: ReviewScreen })))
const resourceId = /^[a-f\d-]+$/

type ShareTokens = Record<string, string>
type SetShareToken = (id: string, token?: string) => void

function PortfolioRoute({ fallback }: { fallback: ReactNode }) {
  const { projectId } = useParams()
  const { pathname, hash } = useLocation()
  if (projectId && !resourceId.test(projectId)) return fallback
  return <ProjectPortal key={pathname + hash} projectId={projectId} token={hash.slice(1)} />
}

function ReviewRoute({ tokens, setToken, onNavigate, onOpenReview, fallback }: {
  tokens: ShareTokens; setToken: SetShareToken; onNavigate: (path: string) => void
  onOpenReview: (id: string, commentId?: string) => void; fallback: ReactNode
}) {
  const { projectId } = useParams()
  const { pathname, search, hash } = useLocation()
  if (!projectId || !resourceId.test(projectId)) return fallback

  const token = hash ? hash.slice(1) : undefined
  const params = new URLSearchParams(search)
  const portfolioId = params.get('project')
  const overviewPath = params.get('from') === 'client-projects' ? '/client-projects'
    : portfolioId && resourceId.test(portfolioId) ? '/project/' + portfolioId : undefined
  const overview = token && overviewPath ? () => onNavigate(overviewPath + hash) : undefined

  return <ReviewScreen key={pathname + search + hash} projectId={projectId}
    token={token} shareToken={tokens[projectId]} onShareToken={(value) => setToken(projectId, value)}
    initialThread={params.get('comment')} versionId={params.get('version') ?? undefined}
    onProjectOverview={overview} onOpenReview={onOpenReview} onProjects={() => onNavigate('/')} />
}

export function WorkspaceRoutes() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [tokens, setTokens] = useState<ShareTokens>({})

  function goTo(path: string) {
    void navigate(path)
    window.scrollTo(0, 0)
  }

  function openReview(projectId: string, commentId?: string) {
    goTo('/review/' + projectId + (commentId ? '?comment=' + encodeURIComponent(commentId) : ''))
  }

  function setToken(projectId: string, token?: string) {
    setTokens((current) => {
      if (current[projectId] === token) return current
      const next = { ...current }
      if (token) next[projectId] = token
      else delete next[projectId]
      return next
    })
  }

  const workspace = <OwnerWorkspace onNavigate={goTo} onOpenReview={openReview} analytics={pathname === '/analytics'}
    tokens={tokens} setToken={setToken} clearTokens={() => setTokens({})} />

  return <Routes>
    <Route path="/review/:projectId" caseSensitive element={<ReviewRoute tokens={tokens} setToken={setToken}
      onNavigate={goTo} onOpenReview={openReview} fallback={workspace} />} />
    <Route path="/project/:projectId" caseSensitive element={<PortfolioRoute fallback={workspace} />} />
    <Route path="/client-projects" caseSensitive element={<PortfolioRoute fallback={workspace} />} />
    <Route path="*" element={workspace} />
  </Routes>
}
