import { Suspense } from 'react'
import { BrowserRouter } from 'react-router'
import { WorkspaceRoutes } from './app/WorkspaceRoutes.tsx'
import { WorkspaceStatus } from './shared/ui/WorkspaceStatus.tsx'

export default function App() {
  return <BrowserRouter>
    <Suspense fallback={<WorkspaceStatus />}>
      <WorkspaceRoutes />
    </Suspense>
  </BrowserRouter>
}
