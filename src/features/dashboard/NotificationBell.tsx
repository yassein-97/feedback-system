import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import type { Notifications } from '../../../shared/workflow.ts'
import { errorMessage, request } from '../../api.ts'
import { Dialog } from '../../Dialog.tsx'
import { Notice } from '../../ui.tsx'
import { useVisiblePolling } from '../../useVisiblePolling.ts'
import { ActivityList } from './ActivityList.tsx'
import type { OpenReview } from './ActivityList.tsx'
import './activity.css'

export function NotificationBell({ onOpenReview }: { onOpenReview: OpenReview }) {
  const [snapshot, setSnapshot] = useState<Notifications>()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [alert, setAlert] = useState('')
  const revision = useRef(0)
  const lastSeen = useRef<number | undefined>(undefined)
  const unread = snapshot?.unread ?? 0

  const refresh = useCallback(async (signal: AbortSignal) => {
    if (busy) return
    const version = revision.current
    try {
      const data = await request<Notifications>('/notifications', { signal })
      if (!signal.aborted && version === revision.current) {
        const prior = lastSeen.current
        const newest = Math.max(0, ...data.items.map(({ id }) => id))
        if (prior !== undefined && newest > prior) {
          const arrivals = data.items.filter((item) => !item.read && item.id > prior)
          const latest = arrivals[0]
          if (latest) setAlert(arrivals.length === 1 ? latest.author + ' commented on ' + latest.projectName
            : arrivals.length + ' new client comments')
        }
        lastSeen.current = Math.max(prior ?? 0, newest)
        setSnapshot(data)
        setFailure('')
      }
    } catch (error) {
      if (!signal.aborted && version === revision.current) setFailure(errorMessage(error))
    }
  }, [busy])

  useVisiblePolling(refresh, open ? 3000 : 5000)

  useEffect(() => {
    if (!alert) return
    const timer = window.setTimeout(() => setAlert(''), 6000)
    return () => window.clearTimeout(timer)
  }, [alert])

  function openNotifications() {
    setAlert('')
    setOpen(true)
  }

  async function mark(scope: 'one' | 'through', id: number) {
    revision.current += 1
    setBusy(true)
    setFailure('')
    try {
      setSnapshot(await request<Notifications>('/notifications', { method: 'PATCH', body: { scope, id } }))
    } catch (error) {
      setFailure(errorMessage(error))
      throw error
    } finally {
      setBusy(false)
    }
  }

  return <>
    <button type="button" className="icon-button notification-bell" data-tooltip="Notifications"
      aria-label={unread ? 'Notifications, ' + unread + ' unread' : 'Notifications'}
      aria-haspopup="dialog" onClick={openNotifications}>
      <Bell size={18} aria-hidden="true" />
      {unread > 0 && <span className="notification-count" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
    </button>
    <span className="status-announcement" role="status">
      {alert || (unread > 0 ? unread + (unread === 1 ? ' unread client comment' : ' unread client comments') : '')}
    </span>
    {alert && !open && <button type="button" className="notification-preview" onClick={openNotifications}>
      <Bell size={16} aria-hidden="true" />{alert}
    </button>}
    {open && <Dialog title="Notifications" busy={busy} onClose={() => setOpen(false)}>
      <p className="dialog-description">{unread ? unread + ' unread' : 'You’re up to date'}</p>
      {snapshot && snapshot.items.length > 0
        ? <ActivityList items={snapshot.items} notifications onOpen={async (item) => {
          if (busy) return
          try {
            if (!item.read) await mark('one', item.id)
            setOpen(false)
            onOpenReview(item.projectId, item.commentId ?? undefined)
          } catch { /* The notification retry is shown in the dialog. */ }
        }} />
        : !failure && <p>{snapshot ? 'New client comments will appear here.' : 'Loading notifications…'}</p>}
      {failure && <Notice message={failure} />}
      {unread > 0 && snapshot && <footer className="dialog-actions">
        <button className="button" disabled={busy} onClick={() => {
          void mark('through', Math.max(...snapshot.items.map((item) => item.id))).catch(() => {})
        }}>Mark all as read</button>
      </footer>}
    </Dialog>}
  </>
}
