import { useRef } from 'react'
import { MessageCircle, Search, X } from 'lucide-react'

export function Brand() {
  return <span className="brand">
    <img className="brand-mark" src="/crm-logo.png" alt="" width={200} height={141} />
    <span>RMC <span className="brand-name">Design Feedback</span></span>
  </span>
}

export function SearchField({ label, value, onChange }: {
  label: string; value: string; onChange: (value: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return <div className="search-field">
    <Search size={16} aria-hidden="true" />
    <input ref={input} type="search" placeholder={label} aria-label={label}
      value={value} onChange={(event) => onChange(event.target.value)} />
    {value && <button type="button" className="search-clear" aria-label="Clear search"
      onClick={() => { onChange(''); input.current?.focus() }}>
      <X size={14} aria-hidden="true" />
    </button>}
  </div>
}

export function Avatar({ name, owner = false }: { name: string; owner?: boolean }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('')
  return <span className={'avatar' + (owner ? ' avatar-owner' : '')} aria-hidden="true">{initials}</span>
}

export function Notice({ message }: { message: string }) {
  return <p className="notice" role="alert">{message}</p>
}

export function EmptyFeedback({ title, children }: { title: string; children: string }) {
  return <div className="empty-feedback">
    <span className="empty-icon"><MessageCircle size={23} aria-hidden="true" /></span>
    <h3>{title}</h3><p>{children}</p>
  </div>
}
