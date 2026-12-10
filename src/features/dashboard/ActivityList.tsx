import { ArrowUpRight, CircleCheck, CornerDownRight, MessageCircle } from 'lucide-react'
import type { ClientActivity } from '../../../shared/workflow.ts'

export type OpenReview = (projectId: string, commentId?: string) => void
const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const activityDetails = {
  comment: { icon: MessageCircle, verb: 'commented on' },
  reply: { icon: CornerDownRight, verb: 'replied on' },
  approval: { icon: CircleCheck, verb: 'approved' },
}

export function ActivityList({ items, onOpen, notifications = false }: {
  items: ClientActivity[]; onOpen: (item: ClientActivity) => void; notifications?: boolean
}) {
  return <ul className="activity-list">
    {items.map((item) => {
      const { icon: Icon, verb } = activityDetails[item.kind]
      return <li key={item.id}>
        <button type="button" className="activity-row" onClick={() => onOpen(item)}>
          <span className={'activity-icon activity-' + item.kind}><Icon size={17} aria-hidden="true" /></span>
          <span className="activity-content">
            <span><strong>{item.author}</strong> {verb} <strong>{item.projectName}</strong></span>
            <time dateTime={item.createdAt}>{date.format(new Date(item.createdAt))}</time>
          </span>
          {notifications && !item.read && <span className="activity-unread" aria-label="Unread" />}
          <ArrowUpRight size={15} className="activity-arrow" aria-hidden="true" />
        </button>
      </li>
    })}
  </ul>
}
