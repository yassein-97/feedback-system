import { useId, useRef } from 'react'
import { Plus, X } from 'lucide-react'

export type ProjectUrlDraft = { id: number; value: string }

export function ProjectUrlFields({ rows, multiple, importOrigins, disabled, onChange }: {
  rows: ProjectUrlDraft[]
  multiple: boolean
  importOrigins: string[] | null
  disabled: boolean
  onChange: (update: (current: ProjectUrlDraft[]) => ProjectUrlDraft[]) => void
}) {
  const nextId = useRef(Math.max(...rows.map(({ id }) => id)) + 1)
  const focusId = useRef<number>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const helpId = useId()
  const visibleRows = multiple ? rows : rows.slice(0, 1)
  const help = importOrigins === null ? 'Enter publicly accessible HTTPS page URLs.'
    : importOrigins.length ? 'Approved domains include ' + importOrigins.map((value) => new URL(value).host).join(', ') + '.'
      : 'Website URL imports are disabled in this workspace.'

  function addUrl() {
    const id = nextId.current++
    focusId.current = id
    onChange((current) => [...current, { id, value: '' }])
  }

  function removeUrl(id: number) {
    onChange((current) => current.filter((row) => row.id !== id))
    addButton.current?.focus()
  }

  function setUrl(id: number, value: string) {
    onChange((current) => current.map((row) => row.id === id ? { ...row, value } : row))
  }

  return <div className="project-url-list">
    {visibleRows.map(({ id, value }, index) => <div className="project-url-row" key={id}>
      <label>{multiple ? `Page URL ${index + 1}` : 'Landing page URL'}
        <input type="url" name="url" value={value} autoComplete="url" disabled={disabled}
          aria-describedby={index === 0 ? helpId : undefined}
          placeholder={(importOrigins?.[0] ?? 'https://example.com') + '/landing-page/'} maxLength={2048} required
          ref={(node) => {
            if (!node || focusId.current !== id) return
            focusId.current = null
            node.focus()
          }}
          onChange={(event) => setUrl(id, event.target.value)} />
      </label>
      {multiple && rows.length > 2 && <button className="icon-button" type="button" disabled={disabled}
        aria-label={`Remove page URL ${index + 1}`} onClick={() => removeUrl(id)}>
        <X size={17} aria-hidden="true" />
      </button>}
    </div>)}
    {multiple && <button className="button button-small" type="button" disabled={disabled} ref={addButton} onClick={addUrl}>
      <Plus size={16} aria-hidden="true" />Add URL
    </button>}
    <p className="field-help" id={helpId}>{help}</p>
  </div>
}
