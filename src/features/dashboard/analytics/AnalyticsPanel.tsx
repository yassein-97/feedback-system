import { useId } from 'react'
import type { ReactNode } from 'react'

export function AnalyticsPanel({ title, description, actions, className, children }: {
  title: string
  description: string
  actions?: ReactNode
  className: string
  children: ReactNode
}) {
  const titleId = useId()
  return <section aria-labelledby={titleId}
    className={`analytics-panel min-w-0 rounded-panel border border-line bg-white p-[16px] shadow-card ${className}`}>
    <header className="analytics-panel-header mb-[15px] flex flex-wrap items-start justify-between gap-x-[12px] gap-y-[9px]">
      <div className="report-intro">
        <h2 className="text-[16px] font-[650] leading-[1.3] tracking-[-0.02em] text-ink" id={titleId}>{title}</h2>
        <p className="mt-[3px] text-[12px] text-muted">{description}</p>
      </div>
      {actions}
    </header>
    {children}
  </section>
}
