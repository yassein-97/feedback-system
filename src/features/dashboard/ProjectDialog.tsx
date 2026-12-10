import { useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { limits } from '../../../shared/review.ts'
import type { Project } from '../../../shared/review.ts'
import type { Portfolio, ProjectType } from '../../../shared/portfolio.ts'
import { errorMessage, request, RequestError } from '../../api.ts'
import { Dialog } from '../../Dialog.tsx'
import { Notice } from '../../ui.tsx'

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
  const [urls, setUrls] = useState([{ id: 0, value: '' }, { id: 1, value: '' }])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const nextUrlId = useRef(2)
  const focusUrlId = useRef<number>(null)
  const addUrlButton = useRef<HTMLButtonElement>(null)
  const createAttempt = useRef<{ payload: string; key: string }>(null)
  const helpId = useId()
  const multiple = newProject && type !== 'single'
  const visibleUrls = multiple ? urls : urls.slice(0, 1)

  function addUrl() {
    const id = nextUrlId.current++
    focusUrlId.current = id
    setUrls((current) => [...current, { id, value: '' }])
    setError('')
  }

  function removeUrl(id: number) {
    setUrls((current) => current.filter((row) => row.id !== id))
    addUrlButton.current?.focus()
    setError('')
  }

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
      {!project && <>
        <div className="project-url-list">
          {visibleUrls.map(({ id, value }, index) => <div className="project-url-row" key={id}>
            <label>{multiple ? `Page URL ${index + 1}` : 'Landing page URL'}
              <input type="url" name="url" value={value} autoComplete="url" disabled={busy}
                aria-describedby={index === 0 ? helpId : undefined}
                placeholder={(importOrigins?.[0] ?? 'https://example.com') + '/landing-page/'} maxLength={2048} required
                ref={(node) => {
                  if (node && focusUrlId.current === id) { focusUrlId.current = null; node.focus() }
                }}
                onChange={(event) => {
                  const value = event.target.value
                  setUrls((current) => current.map((row) => row.id === id ? { ...row, value } : row))
                  setError('')
                }} />
            </label>
            {multiple && urls.length > 2 && <button className="icon-button" type="button" disabled={busy}
              aria-label={`Remove page URL ${index + 1}`} onClick={() => removeUrl(id)}><X size={17} aria-hidden="true" /></button>}
          </div>)}
          {multiple && <button className="button button-small" type="button" disabled={busy} ref={addUrlButton} onClick={addUrl}>
            <Plus size={16} aria-hidden="true" />Add URL
          </button>}
          <p className="field-help" id={helpId}>{!canImport ? 'Website URL imports are disabled in this workspace.'
            : importOrigins === null ? 'Enter publicly accessible HTTPS page URLs.'
              : 'Approved domains include ' + importOrigins.map((value) => new URL(value).host).join(', ') + '.'}</p>
        </div>
      </>}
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

