import { useEffect, useState } from 'react'
import type { PortfolioReview } from '../../../shared/portfolio.ts'
import { errorMessage, request, RequestError } from '../../shared/api/client.ts'
import { Brand, Notice } from '../../shared/ui/index.ts'
import { Button } from '../../shared/ui/Button.tsx'
import { ReviewAccessForm } from '../sharing/ReviewAccessForm.tsx'
import { ProjectSection } from './ProjectSection.tsx'
import type { ClientProject } from './ProjectSection.tsx'
import './portfolio.css'

export function ProjectPortal({ projectId, token }: { projectId?: string; token: string }) {
  const [projects, setProjects] = useState<ClientProject[]>()
  const [failure, setFailure] = useState<{ message: string; status: number }>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const options = { token, signal: controller.signal }
    const load = projectId
      ? request<PortfolioReview>('/portfolios/' + projectId + '/review', options).then((project) => [{ ...project, id: projectId }])
      : request<{ projects: ClientProject[] }>('/client-projects/review', options).then((result) => result.projects)
    load.then((data) => {
      if (!controller.signal.aborted) { setProjects(data); setFailure(undefined) }
    }).catch((error) => {
      if (!controller.signal.aborted) {
        setFailure({ message: errorMessage(error), status: error instanceof RequestError ? error.status : 0 })
      }
    })
    return () => controller.abort()
  }, [projectId, token, retry])

  function reload() { setFailure(undefined); setRetry((attempt) => attempt + 1) }

  if (failure?.status === 423) return <ReviewAccessForm path={projectId ? '/portfolios/' + projectId + '/access' : '/client-projects/access'}
    token={token} onUnlocked={reload} />
  if (failure) return <main className="standalone"><Brand /><h1>Project review unavailable</h1><Notice message={failure.message} />
    {failure.status !== 404 && <Button onClick={reload}>Try again</Button>}
  </main>
  if (!projects) return <main className="standalone"><Brand />
    <p role="status">{projectId ? 'Loading project…' : 'Loading projects…'}</p>
  </main>

  const bundled = !projectId
  return <div className="project-portal min-h-svh bg-white">
    <header className="project-portal-header shadow-toolbar">
      <div className="mx-auto flex min-h-[54px] max-w-[1200px] items-center px-[clamp(16px,4vw,36px)] py-2"><Brand /></div>
    </header>
    <main className="project-portal-main mx-auto max-w-[1200px] px-[clamp(16px,4vw,36px)] pt-6 pb-10 max-[560px]:pt-4 max-[560px]:pb-[26px]">
      {bundled && <h1 className="portfolio-page-heading mb-6 text-[clamp(22px,3vw,27px)] font-[650] tracking-[-.025em] text-ink">Your projects</h1>}
      {projects.length ? <div className="portfolio-projects grid gap-8">
        {projects.map((project) => <ProjectSection project={project} token={token} bundled={bundled} key={project.id} />)}
      </div> : <p className="py-4 text-muted">There are no projects ready for review.</p>}
    </main>
  </div>
}
