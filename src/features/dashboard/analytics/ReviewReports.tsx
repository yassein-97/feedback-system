import { useCallback, useId, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Download, SlidersHorizontal } from 'lucide-react'
import { operationalStatuses } from '../../../../shared/reporting.ts'
import type { AuditLog, Metric, ReviewReport } from '../../../../shared/reporting.ts'
import { errorMessage, request, requestBlob } from '../../../shared/api/client.ts'
import { Notice } from '../../../shared/ui/index.ts'
import { useVisiblePolling } from '../../../shared/hooks/useVisiblePolling.ts'
import type { OpenReview } from '../ActivityList.tsx'
import { AnalyticsPanel } from './AnalyticsPanel.tsx'
import './report-mobile.css'

const decimals = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 })
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function formatDate(value: string | null) {
  return value ? dateTime.format(new Date(value)) : '—'
}

function queryOf(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  const params = new URLSearchParams()
  for (const [key, value] of new FormData(event.currentTarget)) {
    if (typeof value === 'string' && value.trim()) params.set(key, value.trim())
  }
  return params.toString()
}

function useReport<T>(path: string, query: string) {
  const key = path + '?' + query
  const [response, setResponse] = useState<{ key: string; data?: T; previous?: T; failure?: string }>()
  const [retry, setRetry] = useState(0)
  const refresh = useCallback(async (signal: AbortSignal) => {
    try {
      const data = await request<T>(key, { signal })
      if (!signal.aborted) setResponse({ key, data, previous: data })
    } catch (error) {
      if (!signal.aborted) setResponse((last) => ({ key, failure: errorMessage(error), previous: last?.previous }))
    }
  }, [key])
  useVisiblePolling(refresh, 15_000, retry)
  return { data: response?.key === key ? response.data : undefined, previous: response?.previous,
    failure: response?.key === key ? response.failure : undefined, retry: () => setRetry((attempt) => attempt + 1) }
}

function ExportButton({ path, filename }: { path: string; filename: string }) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  async function download() {
    setBusy(true); setFailure('')
    try {
      const blob = await requestBlob(path, {})
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (error) { setFailure(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <div className="report-export">
    <button type="button" className="button button-small" disabled={busy} onClick={download}>
      <Download size={15} aria-hidden="true" />{busy ? 'Preparing export…' : 'Export CSV'}</button>
    {failure && <Notice message={failure} />}
  </div>
}

function ReportFilters({ query, onSubmit, children }: {
  query: string; onSubmit: (event: FormEvent<HTMLFormElement>) => void; children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const formId = useId()
  const activeCount = [...new URLSearchParams(query)].length

  return <>
    <button type="button" className="button report-filter-toggle" aria-expanded={open} aria-controls={formId}
      aria-label={activeCount ? `Filters, ${activeCount} active` : undefined} onClick={() => setOpen((value) => !value)}>
      <SlidersHorizontal size={16} aria-hidden="true" />Filters
      {activeCount > 0 && <span className="filter-count" aria-hidden="true">{activeCount}</span>}
    </button>
    <form className="report-filters" id={formId} data-open={open} onSubmit={onSubmit}>
      {children}
      <button type="submit" className="button">Apply filters</button>
    </form>
  </>
}

function MetricValue({ metric, format }: { metric: Metric; format: (value: number) => string }) {
  return <span>{metric.value === null ? '—' : format(metric.value)} <small>({metric.sampleSize} measured)</small></span>
}

export function OperationalReport({ onOpen }: { onOpen: OpenReview }) {
  const [query, setQuery] = useState('')
  const report = useReport<ReviewReport>('/reports/reviews', query)
  const { data } = report
  const options = data?.options ?? report.previous?.options
  const metrics = data?.metrics
  return <AnalyticsPanel className="staff-report analytics-report mt-[14px]" title="Review operations"
    description="Filter by current review date in UTC. Drafts use their creation date."
    actions={data && <ExportButton key={query} filename="review-report.csv" path={'/reports/reviews/export?' + query} />}>
    <ReportFilters query={query} onSubmit={(event) => setQuery(queryOf(event))}>
      <label>Project<select name="project" aria-label="Project"><option value="">All projects</option>
        {options?.portfolios.map((portfolio) => <option key={portfolio.id} value={portfolio.id}>{portfolio.name}</option>)}
      </select></label>
      <label>Owner<select name="owner" aria-label="Owner"><option value="">All owners</option>
        {options?.owners.map((owner) => <option key={owner}>{owner}</option>)}
      </select></label>
      <label>Client<select name="client" aria-label="Client"><option value="">All clients</option>
        {options?.clients.map((client) => <option key={client}>{client}</option>)}
      </select></label>
      <label>Status<select name="status" aria-label="Status"><option value="">All states</option>
        {Object.entries(operationalStatuses).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
      </select></label>
      <label>From<input name="from" type="date" /></label><label>To<input name="to" type="date" /></label>
    </ReportFilters>
    {report.failure && <div className="dashboard-failure mt-[14px] flex flex-wrap items-center gap-[10px]"><Notice message={report.failure} />
      <button type="button" className="button button-small" onClick={report.retry}>Retry report</button></div>}
    {!data && !report.failure && <p className="analytics-empty" role="status">Loading review report…</p>}
    {data && <>
      <dl className="report-counts" aria-label="Filtered review counts">
        <div><dt>Active pages</dt><dd>{data.counts.active}</dd></div>
        {Object.entries(operationalStatuses).map(([status, label]) => <div key={status} data-tone={status}>
          <dt>{label}</dt><dd>{data.counts[status as keyof typeof operationalStatuses]}</dd></div>)}
      </dl>
      {metrics && <section className="report-performance" aria-label="Approval performance">
        <h3>Approval performance</h3>
        <p className="analytics-empty">{data.period.from || data.period.to
          ? `${data.period.from ?? 'Earliest record'} to ${data.period.to ?? 'Today'} (UTC)` : 'All recorded periods'}.
          Approval metrics use the decision date. Turnaround uses the date of the next review. Duration calculations require both timestamps.</p>
        <dl className="report-performance-grid">
          <div><dt>Average approval time</dt><dd><MetricValue metric={metrics.approvalHours} format={(v) => decimals.format(v) + ' hr'} /></dd></div>
          <div><dt>Average revision turnaround</dt><dd><MetricValue metric={metrics.revisionHours} format={(v) => decimals.format(v) + ' hr'} /></dd></div>
          <div><dt>Average revision rounds</dt><dd><MetricValue metric={metrics.revisionRounds} format={decimals.format} /></dd></div>
          <div><dt>First-round approval rate</dt><dd><MetricValue metric={metrics.firstRoundRate} format={percent.format} /></dd></div>
        </dl>
      </section>}
      <div className="report-table-scroll max-w-full overflow-x-auto">
        <table className="report-table" role="table"><caption className="report-caption">Landing pages</caption>
          <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Page</th>
            <th scope="col" role="columnheader">Project</th><th scope="col" role="columnheader">Status</th>
            <th scope="col" role="columnheader">Review due</th><th scope="col" role="columnheader">Exceptions</th></tr></thead>
          <tbody role="rowgroup">{data.pages.map((page) => <tr key={page.id} role="row">
            <th scope="row" role="rowheader">
              <button type="button" className="report-link" onClick={() => onOpen(page.id)}>{page.name}</button>
            </th>
            <td role="cell"><span className="report-field-label" aria-hidden="true">Project</span>{page.portfolioName}</td>
            <td role="cell"><span className="report-field-label" aria-hidden="true">Status</span>
              <span className="report-status" data-tone={page.status}>
                <span className="chart-key-dot" aria-hidden="true" />{operationalStatuses[page.status]}
              </span>
            </td>
            <td role="cell"><span className="report-field-label" aria-hidden="true">Review due</span>{formatDate(page.dueAt)}</td>
            <td role="cell"><span className="report-field-label" aria-hidden="true">Exceptions</span>
              {page.mandatoryComments > 0 && <p>{page.mandatoryComments} unresolved mandatory</p>}
              {page.aging && <p>In review for at least seven days</p>}
              {page.captureFailedAt && <p>Capture failed {formatDate(page.captureFailedAt)}</p>}
              {!page.mandatoryComments && !page.aging && !page.captureFailedAt && '—'}</td>
          </tr>)}</tbody>
        </table>
        {!data.pages.length && <p className="analytics-empty">No landing pages match these filters.</p>}
      </div>
      {!data.tasksAvailable && <p className="analytics-empty">Task exceptions require a connected CRM task source.</p>}
    </>}
  </AnalyticsPanel>
}

export function AuditReport({ onOpen }: { onOpen: OpenReview }) {
  const [filter, setFilter] = useState('')
  const [cursor, setCursor] = useState<AuditLog['next']>(null)
  const params = new URLSearchParams(filter)
  if (cursor) { params.set('beforeAt', cursor.at); params.set('beforeId', cursor.id) }
  const report = useReport<AuditLog>('/reports/audit', params.toString())
  const { data } = report
  const options = data ?? report.previous
  return <AnalyticsPanel className="staff-report analytics-report mt-[14px]" title="Audit trail"
    description="Link opens, verified activity and approval decisions appear as separate events."
    actions={data && <ExportButton key={filter} filename="review-audit.csv" path={'/reports/audit/export?' + filter} />}>
    <ReportFilters query={filter} onSubmit={(event) => { setFilter(queryOf(event)); setCursor(null) }}>
      <label>Page<select name="page" aria-label="Page"><option value="">All pages</option>
        {options?.pages.map((page) => <option key={page.id} value={page.id}>{page.name}</option>)}
      </select></label>
      <label>Actor<input name="actor" maxLength={100} /></label>
      <label>Action<select name="action" aria-label="Action"><option value="">All actions</option>
        {options?.actions.map((action) => <option key={action}>{action}</option>)}
      </select></label>
      <label>From (UTC)<input name="from" type="date" /></label><label>To (UTC)<input name="to" type="date" /></label>
    </ReportFilters>
    {report.failure && <div className="dashboard-failure mt-[14px] flex flex-wrap items-center gap-[10px]"><Notice message={report.failure} />
      <button type="button" className="button button-small" onClick={report.retry}>Retry audit log</button></div>}
    {!data && !report.failure && <p className="analytics-empty" role="status">Loading audit events…</p>}
    {data && <>
      <div className="report-table-scroll max-w-full overflow-x-auto">
        <table className="report-table audit-table" role="table"><caption className="report-caption">Audit events</caption>
          <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">When</th>
            <th scope="col" role="columnheader">Action</th><th scope="col" role="columnheader">Actor</th>
            <th scope="col" role="columnheader">Page</th><th scope="col" role="columnheader">Details</th></tr></thead>
          <tbody role="rowgroup">{data.items.map((event) => <tr key={event.id} role="row">
            <td className="audit-when" role="cell"><time dateTime={event.occurredAt}>{formatDate(event.occurredAt)}</time></td>
            <th scope="row" role="rowheader">{event.action}</th>
            <td role="cell"><span className="report-field-label" aria-hidden="true">Actor</span>{event.actor} <small>({event.role})</small></td>
            <td role="cell"><span className="report-field-label" aria-hidden="true">Page</span>{event.pageId && !event.pageDeleted
              ? <button type="button" className="report-link" onClick={() => onOpen(event.pageId!)}>{event.pageName ?? event.pageId}</button>
              : event.pageName ?? event.pageId ?? '—'}{event.pageDeleted && <small> (deleted)</small>}</td>
            <td className="audit-detail-cell" role="cell"><details><summary>Event details</summary><dl className="audit-details">
              <dt>Target</dt><dd>{event.targetId}</dd><dt>Correlation ID</dt><dd>{event.correlationId}</dd>
              {event.before && <><dt>Before</dt><dd>{event.before}</dd></>}
              {event.after && <><dt>After</dt><dd>{event.after}</dd></>}
            </dl></details></td>
          </tr>)}</tbody>
        </table>
        {!data.items.length && <p className="analytics-empty">No audit events match these filters.</p>}
      </div>
      {(cursor || data.next) && <div className="report-pagination mt-[8px] flex justify-end gap-[6px]">
        {cursor && <button className="button button-small" onClick={() => setCursor(null)}>Newest events</button>}
        {data.next && <button className="button button-small" onClick={() => setCursor(data.next)}>Older events</button>}
      </div>}
    </>}
  </AnalyticsPanel>
}
