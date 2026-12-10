import { useState } from 'react'
import type { FormEvent } from 'react'
import { Eye, EyeOff, MessageCircle } from 'lucide-react'
import { errorMessage, request } from '../../shared/api/client.ts'
import { Brand, Notice } from '../../shared/ui/index.ts'
import { Button } from '../../shared/ui/Button.tsx'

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

  return <main className="signin grid min-h-svh bg-white lg:grid-cols-[minmax(0,1fr)_auto]">
    <div className="signin-backdrop hidden bg-surface bg-[url('/crm-auth-bg.jpg')] bg-cover bg-center bg-no-repeat lg:block" aria-hidden="true" />
    <section className="signin-main flex min-w-0 items-center justify-center px-4 py-12 sm:px-6 lg:relative lg:w-[36rem] lg:px-16 lg:shadow-[0_1px_3px_#0000001a,0_1px_2px_#0000000f] xl:w-[38rem] xl:px-20">
      <div className="signin-content w-full max-w-[28rem]">
        <Brand large />
        <h1 className="mt-8 text-[24px]/[36px] font-semibold tracking-[-.025em] text-ink">{resume ? 'Sign in to continue' : 'Sign in to your workspace'}</h1>
        <p className="mt-1.5 text-muted">{resume ? 'You’ll return to the review after signing in.' : 'Manage landing page reviews and respond to client feedback.'}</p>
        <form className="form-stack mt-7 gap-5" onSubmit={submit}>
          <label>Email<input type="text" name="email" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={254} required /></label>
          <div className="password-field relative">
            <label>Password<input className="pr-[42px]" type={showPassword ? 'text' : 'password'} name="password" autoComplete="current-password" maxLength={256} required /></label>
            <button type="button" className="icon-button absolute right-1 bottom-1 size-[30px] border-transparent text-muted shadow-none" aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((visible) => !visible)}>
              {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
            </button>
          </div>
          {error && <Notice message={error} />}
          <Button className="mt-1 w-full" variant="primary" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
        </form>
        <p className="signin-client-note mt-7 flex items-start gap-[7px] border-t border-line pt-4 text-[13px] text-muted">
          <MessageCircle className="mt-px text-primary" size={16} aria-hidden="true" />Clients can open their shared review link directly.
        </p>
      </div>
    </section>
  </main>
}
