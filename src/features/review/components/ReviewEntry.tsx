import { Brand, Notice } from '../../../shared/ui/index.ts'
import { SignIn } from '../../auth/SignIn.tsx'
import { ReviewAccessForm } from '../../sharing/ReviewAccessForm.tsx'
import type { ReviewFailure } from '../hooks/useReviewData.ts'

export function ReviewEntry({ path, token, failure, syncError, onRetry, onProjects, onProjectOverview }: {
  path: string
  token?: string
  failure?: ReviewFailure
  syncError: string
  onRetry: () => void
  onProjects: () => void
  onProjectOverview?: () => void
}) {
  if (failure?.status === 423 && token) {
    return <ReviewAccessForm path={path + '/access'} token={token} onUnlocked={onRetry} />
  }
  if (failure?.status === 401 && token === undefined) return <SignIn resume onSignIn={onRetry} />

  return <main className="standalone">
    <Brand />
    {failure ? <>
      <h1>Review unavailable</h1>
      <p>{failure.message}</p>
      {onProjectOverview && <button className="button" onClick={onProjectOverview}>Project overview</button>}
      {token === undefined && <button className="button button-primary" onClick={onProjects}>Go to workspace</button>}
    </> : syncError ? <>
      <h1>Couldn’t load the review</h1>
      <Notice message={syncError} />
      <button className="button button-primary" onClick={onRetry}>Try again</button>
    </> : <p role="status">Loading review…</p>}
  </main>
}
