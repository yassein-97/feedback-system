import { useCallback, useRef, useState } from 'react'
import type { Portfolio } from '../../../../shared/portfolio.ts'
import type { Project } from '../../../../shared/review.ts'
import { errorMessage, request, RequestError } from '../../../shared/api/client.ts'
import { useVisiblePolling } from '../../../shared/hooks/useVisiblePolling.ts'

export type WorkspaceProjects = {
  projects: Project[]
  portfolios: Portfolio[]
  importOrigins: string[] | null
}

export function useWorkspaceProjects(enabled: boolean, onSignOut: () => void) {
  const [workspace, setWorkspace] = useState<WorkspaceProjects>()
  const [failure, setFailure] = useState('')
  const [attempt, setAttempt] = useState(0)
  const revision = useRef(0)

  const load = useCallback(async (signal: AbortSignal) => {
    if (!enabled) return
    const version = revision.current
    try {
      const [data, { portfolios }] = await Promise.all([
        request<Omit<WorkspaceProjects, 'portfolios'>>('/projects', { signal }),
        request<{ portfolios: Portfolio[] }>('/portfolios', { signal }),
      ])
      if (signal.aborted || version !== revision.current) return
      setWorkspace({ ...data, portfolios })
      setFailure('')
    } catch (error) {
      if (signal.aborted || version !== revision.current) return
      if (error instanceof RequestError && (error.status === 401 || error.status === 403)) onSignOut()
      else setFailure(errorMessage(error))
    }
  }, [enabled, onSignOut])
  useVisiblePolling(load, 5000, attempt)

  function update(change: (current: WorkspaceProjects) => WorkspaceProjects) {
    revision.current += 1
    setWorkspace((current) => current && change(current))
  }

  function reload() {
    setFailure('')
    setAttempt((current) => current + 1)
  }

  return { workspace, failure, setFailure, update, reload }
}
