import { useCallback, useState } from 'react'
import { CircleCheck, Clock3, FolderOpen, MessageCircle } from 'lucide-react'
import { reviewStatuses } from '../../../shared/workflow.ts'
import type { Analytics, ProductionPeriod, ReviewStatus } from '../../../shared/workflow.ts'
import { errorMessage, request } from '../../api.ts'
import { Notice } from '../../ui.tsx'
import { useVisiblePolling } from '../../useVisiblePolling.ts'
import { ActivityList } from './ActivityList.tsx'
import type { OpenReview } from './ActivityList.tsx'
import { AuditReport, OperationalReport } from './ReviewReports.tsx'
import './analytics.css'

const number = new Intl.NumberFormat()
const percent = new Intl.NumberFormat(undefined, { style: 'percent' })
const reviewStatusKeys = Object.keys(reviewStatuses) as ReviewStatus[]

function WorkspaceMetrics({ data }: { data: Analytics }) {
  const cards = [
    { label: 'Landing pages', amount: data.total, Icon: FolderOpen, tone: 'total',
      detail: `${number.format(data.createdThisWeek)} created this week · ${number.format(data.createdThisMonth)} this month` },
    { label: 'Awaiting review', amount: data.status.awaiting_review, Icon: Clock3, tone: 'awaiting_review' },
    { label: 'Changes requested', amount: data.status.changes_requested, Icon: MessageCircle, tone: 'changes_requested' },
    { label: 'Approved', amount: data.status.approved, Icon: CircleCheck, tone: 'approved',
      detail: data.approvalRate === null ? undefined : `${percent.format(data.approvalRate)} of landing pages` },
  ]
  return <section className="analytics-overview" aria-labelledby="analytics-overview-title">
    <h2 id="analytics-overview-title">Workspace overview</h2>
    <dl className="analytics-metrics">{cards.map(({ label, amount, Icon, tone, detail }) => <div className="analytics-stat" key={label} data-tone={tone}>
      <dt><Icon size={17} aria-hidden="true" />{label}</dt>
      <dd>{number.format(amount)}{detail && <small>{detail}</small>}</dd>
    </div>)}</dl>
  </section>
}

function ReviewSnapshot({ data }: { data: Analytics }) {
  return <section className="analytics-panel review-snapshot" aria-labelledby="review-snapshot-title">
    <header className="analytics-panel-header"><div><h2 id="review-snapshot-title">Review status</h2>
      <p>Share of landing pages in each status</p></div></header>
    <ul className="review-status-chart">{reviewStatusKeys.map((status) => {
      const count = data.status[status]
      const proportion = data.total ? count / data.total : 0
      return <li key={status} data-tone={status}>
        <span className="review-status-label"><span className="chart-key-dot" aria-hidden="true" />{reviewStatuses[status]}</span>
        <span className="review-status-value"><strong>{number.format(count)}</strong><span>{percent.format(proportion)}</span></span>
        <div className="review-status-track" aria-hidden="true"><span style={{ width: proportion * 100 + '%' }} /></div>
      </li>
    })}</ul>
    <div className="review-feedback">
      <h3>Client comments</h3>
      <dl>{([
        ['Received', data.comments.total], ['Resolved', data.comments.resolved], ['Unresolved', data.comments.unresolved],
      ] as const).map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{number.format(count)}</dd></div>)}</dl>
    </div>
  </section>
}

function ProductionTrends({ weekly, monthly }: { weekly: ProductionPeriod[]; monthly: ProductionPeriod[] }) {
  const [period, setPeriod] = useState<'week' | 'month'>('week')
  const [active, setActive] = useState<string>()
  const chart = period === 'week' ? weekly : monthly
  const peak = Math.max(1, ...chart.map(({ count }) => count))
  const steps = Math.min(4, peak)
  const step = Math.ceil(peak / steps)
  const max = step * steps
  const ticks = Array.from({ length: steps + 1 }, (_, index) => max - index * step)
  const labels = period === 'week' ? { month: 'short', day: 'numeric' } as const : { month: 'short' } as const
  const short = new Intl.DateTimeFormat(undefined, { ...labels, timeZone: 'UTC' })
  const full = new Intl.DateTimeFormat(undefined, { ...labels, month: 'long', year: 'numeric', timeZone: 'UTC' })
  const points = chart.map(({ start, count }, index) => {
    const date = new Date(start)
    return {
      start, count, current: index === chart.length - 1, shortLabel: short.format(date),
      label: (period === 'week' ? 'Week of ' : '') + full.format(date),
      value: `${number.format(count)} ${count === 1 ? 'page' : 'pages'} created`,
    }
  })
  const selected = points.find(({ start }) => start === active) ?? points.at(-1)

  function changePeriod(next: 'week' | 'month') {
    setPeriod(next)
    setActive(undefined)
  }

  return <section className="analytics-panel production-panel" aria-labelledby="production-title">
    <header className="analytics-panel-header">
      <div><h2 id="production-title">Production trends</h2>
        <p>Landing pages created {period === 'week' ? 'each week' : 'each month'}</p>
      </div>
      <div className="segments" role="group" aria-label="Production interval">
        <button type="button" aria-pressed={period === 'week'} onClick={() => changePeriod('week')}>Weekly</button>
        <button type="button" aria-pressed={period === 'month'} onClick={() => changePeriod('month')}>Monthly</button>
      </div>
    </header>
    <div className="production-graph">
      <div className="production-axis" aria-hidden="true">{ticks.map((tick) => <span key={tick}>{number.format(tick)}</span>)}</div>
      <div className="production-series">
        <div className="production-grid" aria-hidden="true">{ticks.map((tick) => <span key={tick} />)}</div>
        <ol className="production-chart" aria-label={period === 'week' ? 'Last eight weeks' : 'Last six months'}>
          {points.map(({ start, count, current, label, shortLabel, value }) =>
            <li key={start} className={current ? 'current-period' : undefined}>
              <button type="button" className="production-point" aria-label={`${label}, ${value}${current ? ', current period' : ''}`}
                data-active={active === start}
                onMouseEnter={() => setActive(start)}
                onMouseLeave={(event) => { if (!event.currentTarget.matches(':focus-visible')) setActive(undefined) }}
                onFocus={() => setActive(start)} onBlur={() => setActive(undefined)} onClick={() => setActive(start)}
                onKeyDown={(event) => { if (event.key === 'Escape') setActive(undefined) }}>
                <span className="production-track" aria-hidden="true"><span style={{ height: count / max * 100 + '%' }} /></span>
                <time dateTime={start} aria-hidden="true">{shortLabel}</time>
              </button>
              {active === start && <div className="production-tooltip" aria-hidden="true"><strong>{label}</strong><span>{value}</span></div>}
            </li>)}
        </ol>
      </div>
    </div>
    {selected && <p className="production-selection"><strong>{selected.label}</strong><span>{selected.value}</span></p>}
    <div className="production-legend">
      <span><i className="chart-key-dot" aria-hidden="true" />Previous {period === 'week' ? 'weeks' : 'months'}</span>
      <span><i className="chart-key-dot current" aria-hidden="true" />Current {period}</span>
    </div>
  </section>
}

export function WorkspaceAnalytics({ onOpen }: { onOpen: OpenReview }) {
  const [section, setSection] = useState<'report' | 'audit'>('report')
  const [data, setData] = useState<Analytics>()
  const [failure, setFailure] = useState('')
  const [retry, setRetry] = useState(0)
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const snapshot = await request<Analytics>('/analytics?timeZone=' + encodeURIComponent(timeZone), { signal })
      if (!signal.aborted) { setData(snapshot); setFailure('') }
    } catch (error) {
      if (!signal.aborted) setFailure(errorMessage(error))
    }
  }, [timeZone])
  useVisiblePolling(load, 10_000, retry)

  return <div className="analytics">
    <section className="dashboard-heading analytics-heading">
      <div><h1>Analytics</h1><p>Landing page production, review progress, and client feedback.</p></div>
      <div className="segments" role="group" aria-label="Analytics section">
        <button type="button" aria-pressed={section === 'report'} onClick={() => setSection('report')}>Reporting</button>
        <button type="button" aria-pressed={section === 'audit'} onClick={() => setSection('audit')}>Audit trail</button>
      </div>
    </section>
    {section === 'audit' && <AuditReport onOpen={onOpen} />}
    {section === 'report' && <>
      {failure && <div className="dashboard-failure"><Notice message={failure} />
        <button className="button button-small" onClick={() => setRetry((attempt) => attempt + 1)}>Retry analytics</button>
      </div>}
      {!data && !failure && <p className="dashboard-loading" role="status">Loading analytics…</p>}
      {data && <>
        <WorkspaceMetrics data={data} />
        <div className="analytics-detail">
          <ProductionTrends weekly={data.weekly} monthly={data.monthly} />
          <ReviewSnapshot data={data} />
        </div>
      </>}
      <OperationalReport onOpen={onOpen} />
      {data && <section className="analytics-panel staff-report" aria-labelledby="analytics-activity-title">
          <header className="analytics-panel-header"><div><h2 id="analytics-activity-title">Recent client activity</h2>
            <p>Comments, replies, and approvals</p></div></header>
          {data.activity.length > 0 ? <ActivityList items={data.activity}
            onOpen={(item) => onOpen(item.projectId, item.commentId ?? undefined)} />
            : <p className="analytics-empty">Client activity will appear when clients respond to a shared review.</p>}
        </section>}
    </>}
  </div>
}
