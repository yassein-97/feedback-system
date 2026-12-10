import { useCallback, useEffect, useRef, useState } from 'react'
import type { Review, Thread } from '../../../../shared/review.ts'
import type { Workflow } from '../../../../shared/workflow.ts'
import { errorMessage, request, RequestError } from '../../../shared/api/client.ts'
import { forgetComment } from '../../preview/comment-storage.ts'

export const identityPath = '/identity/google'

export type ReviewFailure = { status: number; message: string }
type MutationResult = { id?: string; name?: string; threads?: Thread[]; workflow?: Workflow }

export function useReviewData({ path, versionId, token, onLoaded }: {
  path: string
  versionId?: string
  token?: string
  onLoaded: (review: Review) => void
}) {
  const reviewPath = versionId ? path + '?version=' + encodeURIComponent(versionId) : path
  const [review, setReview] = useState<Review>()
  const [failure, setFailure] = useState<ReviewFailure>()
  const [syncError, setSyncError] = useState('')
  const [retry, setRetry] = useState(0)
  const revision = useRef(0)
  const writing = useRef(false)
  const draftScope = useRef<string | undefined>(undefined)

  const refresh = useCallback(() => {
    setFailure(undefined)
    setSyncError('')
    setRetry((attempt) => attempt + 1)
  }, [])

  const rejectAccess = useCallback((error: RequestError) => {
    if (draftScope.current) void forgetComment(draftScope.current).catch(() => {})
    draftScope.current = undefined
    setReview(undefined)
    setFailure({ status: error.status, message: error.message })
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let pending = false
    let stopped = false

    async function sync() {
      if (stopped || pending || writing.current) return
      pending = true
      const started = revision.current
      // A refresh that started before a local write cannot replace the saved state.
      const isStale = () => controller.signal.aborted || started !== revision.current || writing.current
      try {
        const data = await request<Review>(reviewPath, { token, signal: controller.signal })
        if (isStale()) return
        setReview(data)
        draftScope.current = data.draftScope
        setSyncError('')
        onLoaded(data)
      } catch (error) {
        if (isStale()) return
        if (error instanceof RequestError && [401, 403, 404, 423].includes(error.status)) {
          stopped = true
          rejectAccess(error)
        } else {
          setSyncError(errorMessage(error))
        }
      } finally {
        pending = false
      }
    }

    void sync()
    const refreshVisible = () => { if (!document.hidden) void sync() }
    const timer = window.setInterval(refreshVisible, 5000)
    window.addEventListener('focus', refreshVisible)
    document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshVisible)
      document.removeEventListener('visibilitychange', refreshVisible)
    }
  }, [reviewPath, token, retry, onLoaded, rejectAccess])

  async function mutate(endpoint: string, method: string, body?: unknown, version = review?.version?.id) {
    if (writing.current) throw new Error('A change is being saved. Try again in a moment.')
    writing.current = true
    revision.current += 1
    try {
      const data = await request<MutationResult | undefined>(path + endpoint, {
        method, body, token, versionId: version,
      })
      setReview((current) => current && data ? {
        ...current, threads: data.threads ?? current.threads,
        project: data.workflow ? { ...current.project, workflow: data.workflow } : current.project,
      } : current)
      refresh()
      return data
    } catch (error) {
      if (error instanceof RequestError) {
        if (error.status === 409) refresh()
        if (error.status === 401 || error.status === 423
          || (token !== undefined && error.status === 404 && error.message.includes('review link'))) {
          rejectAccess(error)
        }
      }
      throw error
    } finally {
      writing.current = false
    }
  }

  async function changeIdentity(credential?: string) {
    const savedScope = draftScope.current
    const result = await mutate(identityPath, credential ? 'POST' : 'DELETE', credential ? { credential } : undefined)
    if (savedScope) void forgetComment(savedScope).catch(() => {})
    setReview((current) => current?.google
      ? { ...current, draftScope: undefined, google: { ...current.google, name: result?.name } }
      : current)
  }

  function updateShare(activeShare: boolean) {
    revision.current += 1
    setReview((current) => current && {
      ...current, project: { ...current.project, activeShare },
    })
  }

  return { review, failure, syncError, refresh, mutate, changeIdentity, updateShare }
}
