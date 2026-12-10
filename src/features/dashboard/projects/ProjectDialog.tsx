import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { limits } from '../../../../shared/review.ts'
import type { Project } from '../../../../shared/review.ts'
import type { Portfolio, ProjectType } from '../../../../shared/portfolio.ts'
import { errorMessage, request, RequestError } from '../../../shared/api/client.ts'
import { Dialog } from '../../../shared/ui/Dialog.tsx'
import { Notice } from '../../../shared/ui/index.ts'
import { ProjectUrlFields } from './ProjectUrlFields.tsx'
import type { ProjectUrlDraft } from './ProjectUrlFields.tsx'

const projectTypes = { single: 'Single Landing Page', multiple: 'Multiple Landing Pages', website: 'Website' } satisfies Record<ProjectType, string>

function interruptedCreation(error: unknown) {
  return error instanceof TypeError || (error instanceof RequestError && error.unexpectedResponse
    && ((error.status >= 200 && error.status < 300) || [502, 503, 504].includes(error.status)))
}

async function createProject(body: { name: string; type: ProjectType; urls: string[]; idempotencyKey: string }) {
  const send = () => request<{ portfolio: Portfolio; projects: Project[] }>('/portfolios', { method: 'POST', body })
  try {
    return await send()
  } catch (error) {
    if (!interruptedCreation(error)) throw error
    // The first request may have succeeded before its response was lost.
    try {
      return await send()
    } catch (retryError) {
      if (!interruptedCreation(retryError)) throw retryError
      throw new Error('The connection was interrupted. Select Create project again to safely retry this request.')
    }
  }
}

export function ProjectDialog({ project, portfolio, importOrigins, onClose, onSave, onCreate }: {
  project?: Project; portfolio?: Portfolio; importOrigins: string[] | null
  onClose: () => void; onSave: (project: Project) => void; onCreate: (portfolio: Portfolio, pages: Project[]) => void
}) {
  const canImport = importOrigins === null || importOrigins.length > 0
  const newProject = !project && !portfolio
  const [type, setType] = useState<ProjectType>('single')
  const [urls, setUrls] = useState<ProjectUrlDraft[]>([{ id: 0, value: '' }, { id: 1, value: '' }])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const createAttempt = useRef<{ payload: string; key: string }>(null)
  const multiple = newProject && type !== 'single'
  const visibleUrls = multiple ? urls : urls.slice(0, 1)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || (!project && !canImport)) return
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim()
    const submittedUrls = visibleUrls.map(({ value }) => value.trim())
    setBusy(true)
    setError('')
    try {
      if (newProject) {
        const body = { name, type, urls: submittedUrls }
        const payload = JSON.stringify(body)
        if (createAttempt.current?.payload !== payload) createAttempt.current = { payload, key: crypto.randomUUID() }
        const result = await createProject({ ...body, idempotencyKey: createAttempt.current.key })
        onCreate(result.portfolio, result.projects)
      } else {
        const result = await request<{ project: Project }>(project ? '/projects/' + project.id : '/projects', {
          method: project ? 'PATCH' : 'POST', body: project ? { name } : { name, previewUrl: submittedUrls[0], portfolioId: portfolio?.id },
        })
        onSave(result.project)
      }
    } catch (error) {
      setError(errorMessage(error))
      setBusy(false)
    }
  }

  return <Dialog title={project ? 'Rename landing page' : portfolio ? 'Add landing page' : 'New project'} onClose={onClose} busy={busy}>
    {(project || portfolio) && <p className="dialog-description">{project
      ? 'The new name appears in the workspace and on the client review.' : 'Add a landing page to ' + portfolio?.name + '.'}</p>}
    <form className={'form-stack' + (newProject ? ' new-project-form' : '')} onSubmit={submit}>
      <label>{project || portfolio ? 'Landing page name' : 'Project name'}
        <input name="name" defaultValue={project?.name} placeholder="e.g. Spring launch" maxLength={limits.project} required disabled={busy} />
      </label>
      {newProject && <label>Project Type
        <select aria-label="Project Type" value={type} onChange={(event) => { setType(event.target.value as ProjectType); setError('') }} disabled={busy}>
          {Object.entries(projectTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>}
      {!project && <ProjectUrlFields rows={urls} multiple={multiple} importOrigins={importOrigins} disabled={busy}
        onChange={(update) => { setUrls(update); setError('') }} />}
      {error && <Notice message={error} />}
      <footer className="dialog-actions">
        <button className="button" type="button" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="button button-primary" disabled={busy || (!project && !canImport)}>
          {project ? (busy ? 'Saving…' : 'Save name') : busy ? 'Preparing review…' : portfolio ? 'Add landing page' : 'Create project'}
        </button>
      </footer>
    </form>
  </Dialog>
}

