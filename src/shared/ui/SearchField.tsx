import { useRef } from 'react'
import { Search, X } from 'lucide-react'

export function SearchField({ label, value, onChange }: {
  label: string; value: string; onChange: (value: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return <div className="search-field relative flex items-center rounded-control border border-line-strong bg-white text-muted focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-focus">
    <Search className="ml-[11px]" size={16} aria-hidden="true" />
    <input ref={input} type="search" placeholder={label} aria-label={label}
      className="border-0 bg-transparent px-[9px] py-[7px] text-[13px] focus-visible:outline-none"
      value={value} onChange={(event) => onChange(event.target.value)} />
    {value && <button type="button" className="search-clear mr-[5px] grid size-[27px] shrink-0 place-items-center rounded-control border-0 bg-transparent text-muted hover:bg-surface-raised hover:text-primary" aria-label="Clear search"
      onClick={() => { onChange(''); input.current?.focus() }}>
      <X size={14} aria-hidden="true" />
    </button>}
  </div>
}
