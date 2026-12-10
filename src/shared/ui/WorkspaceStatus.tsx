import { Brand, Notice } from './index.ts'
import { Button } from './Button.tsx'

export function WorkspaceStatus({ error, onRetry }: { error?: string; onRetry?: () => void }) {
  return <main className="standalone">
    <Brand />
    {error ? <>
      <h1>Workspace unavailable</h1>
      <Notice message={error} />
      <Button variant="primary" onClick={onRetry}>Try again</Button>
    </> : <p role="status">Loading workspace…</p>}
  </main>
}
