import { useRef } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '../../shared/ui/Button.tsx'

export function ShareLinkField({ label, value, copied = false, primary = false, disabled, onCopy }: {
  label: string; value: string; copied?: boolean; primary?: boolean; disabled?: boolean; onCopy: (success: boolean) => void
}) {
  const field = useRef<HTMLInputElement>(null)

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      onCopy(true)
    } catch {
      field.current?.focus()
      field.current?.select()
      onCopy(false)
    }
  }

  return <div className="share-link grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
    <label>{label}<input ref={field} readOnly value={value} onFocus={(event) => event.currentTarget.select()} /></label>
    <Button variant={primary ? 'primary' : 'default'} onClick={copy} disabled={disabled}>
      {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
      {copied ? 'Copied' : 'Copy link'}
    </Button>
  </div>
}
