import type { Metric } from '../shared/reporting.ts'

export type MetricRound = { number: number; sentAt: string | null; submittedAt: string | null }
export type MetricApproval = { number: number; approvedAt: string }
export type MetricHistory = { rounds: MetricRound[]; approvals: MetricApproval[]; approved: boolean }

function timeBetween(start: string | null | undefined, end: string | null) {
  if (!start || !end) return null
  const elapsed = (Date.parse(end) - Date.parse(start)) / 3_600_000
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null
}

function average(values: number[]): Metric {
  return { value: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
    sampleSize: values.length }
}

export function performance(history: Iterable<MetricHistory>, inPeriod: (at: string) => boolean) {
  const approvalHours: number[] = []
  const revisionHours: number[] = []
  const revisionRounds: number[] = []
  const firstRounds: number[] = []
  for (const { rounds, approvals, approved } of history) {
    const [firstApproval] = approvals
    for (const [index, round] of rounds.entries()) {
      const next = rounds[index + 1]
      const turnaround = next && timeBetween(round.submittedAt ?? undefined, next.sentAt)
      if (next?.sentAt && turnaround != null && inPeriod(next.sentAt)) revisionHours.push(turnaround)
    }
    if (!approved || !firstApproval || !inPeriod(firstApproval.approvedAt)) continue
    const elapsed = timeBetween(rounds[0]?.sentAt, firstApproval.approvedAt)
    if (elapsed !== null) approvalHours.push(elapsed)
    firstRounds.push(firstApproval.number === 1 ? 1 : 0)
    revisionRounds.push(rounds.filter((round, index) => {
      const next = rounds[index + 1]
      return round.number < firstApproval.number && Boolean(next && timeBetween(round.submittedAt ?? undefined, next.sentAt) !== null)
    }).length)
  }
  return { approvalHours: average(approvalHours), revisionHours: average(revisionHours),
    revisionRounds: average(revisionRounds), firstRoundRate: average(firstRounds) }
}
