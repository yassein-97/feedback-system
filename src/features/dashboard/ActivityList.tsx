import { ArrowUpRight, CircleCheck, CornerDownRight, MessageCircle } from 'lucide-react'
import type { ClientActivity } from '../../../shared/workflow.ts'

export type OpenReview = (projectId: string, commentId?: string) => void
const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const activityDetails = {
  comment: { icon: MessageCircle, verb: 'commented on', color: 'bg-surface-raised text-[#52525b]' },
  reply: { icon: CornerDownRight, verb: 'replied on', color: 'bg-surface-raised text-[#52525b]' },
  approval: { icon: CircleCheck, verb: 'approved', color: 'bg-[var(--secondary-soft)] text-[var(--success)]' },
}

export function ActivityList({ items, onOpen, notifications = false }: {
  items: ClientActivity[]; onOpen: (item: ClientActivity) => void; notifications?: boolean
}) {
  return <ul className={`m-0 grid list-none divide-y divide-line ${notifications ? 'max-h-[min(49vh,360px)] overflow-auto p-[2px]' : 'p-0'}`}>
    {items.map((item) => {
      const { icon: Icon, verb, color } = activityDetails[item.kind]
      return <li key={item.id}>
        <button type="button" className="activity-row flex w-full items-center gap-[10px] rounded-control border-0 bg-transparent px-[7px] py-[10px] text-left hover:bg-surface-raised" onClick={() => onOpen(item)}>
          <span className={`grid size-[32px] shrink-0 place-items-center rounded-panel ${color}`}>
            <Icon size={17} aria-hidden="true" />
          </span>
          <span className="activity-content grid min-w-0 flex-1 gap-[2px] text-[12px] [overflow-wrap:anywhere]">
            <span><strong>{item.author}</strong> {verb} <strong>{item.projectName}</strong></span>
            <time className="text-[11px] text-muted" dateTime={item.createdAt}>{date.format(new Date(item.createdAt))}</time>
          </span>
          {notifications && !item.read && <span className="size-[7px] shrink-0 rounded-full bg-[var(--secondary)]" aria-label="Unread" />}
          <ArrowUpRight size={15} className="text-muted" aria-hidden="true" />
        </button>
      </li>
    })}
  </ul>
}
