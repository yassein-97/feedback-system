import { useState } from 'react'
import type { FormEvent } from 'react'
import { errorMessage, request } from '../../shared/api/client.ts'
import { Brand, Notice } from '../../shared/ui/index.ts'
import { Button } from '../../shared/ui/Button.tsx'

export function ReviewAccessForm({ path, token, onUnlocked }: {
  path: string; token: string; onUnlocked: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get('password')
    setBusy(true)
    setError('')
    try {
      await request(path, { method: 'POST', token, body: { password } })
      onUnlocked()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return <main className="standalone">
    <Brand />
    <h1>Unlock review</h1>
    <form className="form-stack" onSubmit={unlock}>
      <label>Review password
        <input name="password" type="password" autoComplete="current-password" required maxLength={128} disabled={busy} />
      </label>
      {error && <Notice message={error} />}
      <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Unlocking…' : 'Unlock review'}</Button>
    </form>
  </main>
}
