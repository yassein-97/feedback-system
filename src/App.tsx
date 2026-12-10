import { useCallback, useEffect, useState } from 'react'
import { request, errorMessage } from './api.ts'
import { Dashboard } from './features/dashboard/Dashboard.tsx'
import { SignIn } from './features/auth/SignIn.tsx'
import { ReviewScreen } from './features/review/ReviewScreen.tsx'
import { ProjectPortal } from './features/portfolio/ProjectPortal.tsx'
import { Brand, Notice } from './ui.tsx'
import type { OpenReview } from './features/dashboard/ActivityList.tsx'

type Owner = { name: string }
type Navigate = (path: string) => void
type ShareTokens = Record<string, string>

function currentRoute() {
  return { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash }
}

export default function App() {
  const [route, setRoute] = useState(currentRoute)
  const [tokens, setTokens] = useState<ShareTokens>({})
  const clearTokens = useCallback(() => setTokens({}), [])

  useEffect(() => {
    const update = () => setRoute(currentRoute)
    window.addEventListener('popstate', update)
    window.addEventListener('hashchange', update)
    return () => {
      window.removeEventListener('popstate', update)
      window.removeEventListener('hashchange', update)
    }
  }, [])

  function navigate(path: string) {
    window.history.pushState(null, '', path)
    setRoute(currentRoute())
    window.scrollTo(0, 0)
  }

  function setToken(projectId: string, token?: string) {
    setTokens((current) => {
      const next = { ...current }
      if (token) next[projectId] = token
      else delete next[projectId]
      return next
    })
  }

  const openReview: OpenReview = (projectId, commentId) => {
    navigate('/review/' + projectId + (commentId ? '?comment=' + encodeURIComponent(commentId) : ''))
  }

  const portal = /^\/project\/([a-f\d-]+)\/?$/.exec(route.pathname)
  if (portal || /^\/client-projects\/?$/.test(route.pathname)) {
    return <ProjectPortal key={route.pathname + route.hash} projectId={portal?.[1]} token={route.hash.slice(1)} />
  }

  const review = /^\/review\/([a-f\d-]+)\/?$/.exec(route.pathname)
  if (review) {
    const token = route.hash.slice(1)
    const guestToken = route.hash ? token : undefined
    const params = new URLSearchParams(route.search)
    const portfolio = params.get('project')
    const overviewPath = params.get('from') === 'client-projects' ? '/client-projects'
      : portfolio && /^[a-f\d-]+$/.test(portfolio) ? '/project/' + portfolio : undefined
    const overview = guestToken && overviewPath ? () => navigate(overviewPath + route.hash) : undefined
    return <ReviewScreen key={route.pathname + route.search + route.hash} projectId={review[1]}
      token={guestToken} shareToken={tokens[review[1]]} onShareToken={(value) => setToken(review[1], value)}
      initialThread={params.get('comment')} versionId={params.get('version') ?? undefined} onProjectOverview={overview}
      onOpenReview={openReview} onProjects={() => navigate('/')} />
  }
  return <OwnerWorkspace navigate={navigate} openReview={openReview} analytics={route.pathname === '/analytics'}
    tokens={tokens} setToken={setToken}
    clearTokens={clearTokens} />
}

function OwnerWorkspace({ navigate, openReview, analytics, tokens, setToken, clearTokens }: {
  navigate: Navigate; openReview: OpenReview; analytics: boolean
  tokens: ShareTokens
  setToken: (id: string, token?: string) => void
  clearTokens: () => void
}) {
  const [owner, setOwner] = useState<Owner | null>()
  const [failed, setFailed] = useState('')
  const [retry, setRetry] = useState(0)
  const resetOwner = useCallback(() => { clearTokens(); setOwner(null) }, [clearTokens])

  useEffect(() => {
    const controller = new AbortController()
    request<{ owner: Owner | null }>('/session', { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setOwner(data.owner) })
      .catch((error) => { if (!controller.signal.aborted) setFailed(errorMessage(error)) })
    return () => controller.abort()
  }, [retry])

  if (failed) return <main className="standalone"><Brand /><h1>Workspace unavailable</h1><Notice message={failed} />
    <button className="button button-primary" onClick={() => { setFailed(''); setRetry(retry + 1) }}>Try again</button>
  </main>
  if (owner === undefined) return <main className="standalone"><Brand /><p role="status">Loading workspace…</p></main>
  if (!owner) return <SignIn onSignIn={setOwner} />

  return <Dashboard owner={owner} onOpen={openReview} analytics={analytics} onNavigate={navigate}
    tokens={tokens} setToken={setToken}
    onSignOut={resetOwner} />
}
