import { useState } from 'react'
import type { FormEvent } from 'react'
import { Eye, EyeOff, MessageCircle } from 'lucide-react'
import { errorMessage, request } from '../../api.ts'
import { Brand, Notice } from '../../ui.tsx'
import './signin.css'

export function SignIn({ onSignIn, resume = false }: { onSignIn: (owner: { name: string }) => void; resume?: boolean }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const { owner } = await request<{ owner: { name: string } }>('/session', {
        method: 'POST', body: { email: fields.get('email'), password: fields.get('password') },
      })
      onSignIn(owner)
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return <main className="signin">
    <div className="signin-backdrop" aria-hidden="true" />
    <section className="signin-main">
      <div className="signin-content">
        <Brand />
        <h1>{resume ? 'Sign in to continue' : 'Sign in to your workspace'}</h1>
        <p>{resume ? 'You’ll return to the review after signing in.' : 'Manage landing page reviews and respond to client feedback.'}</p>
        <form className="form-stack" onSubmit={submit}>
          <label>Email<input type="text" name="email" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={254} required /></label>
          <div className="password-field">
            <label>Password<input type={showPassword ? 'text' : 'password'} name="password" autoComplete="current-password" maxLength={256} required /></label>
            <button type="button" className="icon-button" aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((visible) => !visible)}>
              {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
            </button>
          </div>
          {error && <Notice message={error} />}
          <div className="signin-actions">
            <button className="button button-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          </div>
        </form>
        <p className="signin-client-note"><MessageCircle size={16} aria-hidden="true" />Clients can open their shared review link directly.</p>
      </div>
    </section>
  </main>
}
