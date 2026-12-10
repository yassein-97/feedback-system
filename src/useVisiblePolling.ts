import { useEffect } from 'react'

export function useVisiblePolling(load: (signal: AbortSignal) => Promise<void>, interval: number, refreshKey = 0) {
  useEffect(() => {
    const controller = new AbortController()
    let pending = false
    async function refresh() {
      if (pending || document.hidden) return
      pending = true
      try { await load(controller.signal) } finally { pending = false }
    }
    void refresh()
    const timer = window.setInterval(refresh, interval)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [load, interval, refreshKey])
}
