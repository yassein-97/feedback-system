export function Avatar({ name, owner = false }: { name: string; owner?: boolean }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('')
  return <span className={'avatar grid size-[34px] shrink-0 place-items-center rounded-full text-[11px] font-[650] uppercase '
    + (owner ? 'avatar-owner bg-secondary-soft text-success' : 'bg-surface-raised text-ink')} aria-hidden="true">{initials}</span>
}
