import { lazy, useEffect, useState } from 'react'
import { errorMessage, request } from '../shared/api/client.ts'
import { SignIn } from '../features/auth/SignIn.tsx'
import { WorkspaceStatus } from '../shared/ui/WorkspaceStatus.tsx'

const Dashboard = lazy(() => import('../features/dashboard/Dashboard.tsx').then(({ Dashboard }) => ({ default: Dashboard })))
type Owner = { name: string }

export function OwnerWorkspace({ onNavigate, onOpenReview, analytics, tokens, setToken, clearTokens }: {
  onNavigate: (path: string) => void; onOpenReview: (projectId: string, commentId?: string) => void
  analytics: boolean; tokens: Record<string, string>; setToken: (id: string, token?: string) => void; clearTokens: () => void
}) {
  const [owner, setOwner] = useState<Owner | null>()
  const [failed, setFailed] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    request<{ owner: Owner | null }>('/session', { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setOwner(data.owner) })
      .catch((error) => { if (!controller.signal.aborted) setFailed(errorMessage(error)) })
    return () => controller.abort()
  }, [retry])

  if (failed) return <WorkspaceStatus error={failed} onRetry={() => { setFailed(''); setRetry((count) => count + 1) }} />
  if (owner === undefined) return <WorkspaceStatus />
  if (!owner) return <SignIn onSignIn={setOwner} />

  return <Dashboard owner={owner} onOpen={onOpenReview} analytics={analytics} onNavigate={onNavigate}
    tokens={tokens} setToken={setToken} onSignOut={() => { clearTokens(); setOwner(null) }} />
}
