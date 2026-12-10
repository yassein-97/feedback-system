import { BarChart3, FolderOpen, LogOut } from 'lucide-react'
import { Avatar, SearchField } from '../../shared/ui/index.ts'
import type { OpenReview } from './ActivityList.tsx'
import { NotificationBell } from './NotificationBell.tsx'

const sections = [
  { path: '/', title: 'Projects', Icon: FolderOpen },
  { path: '/analytics', title: 'Analytics', Icon: BarChart3 },
]

export function WorkspaceSidebar({ analytics, onNavigate }: { analytics: boolean; onNavigate: (path: string) => void }) {
  const current = analytics ? '/analytics' : '/'
  return <aside className="workspace-sidebar sticky top-0 z-[6] flex min-h-svh flex-col items-center gap-[12px] self-start bg-[var(--nav-surface)] px-[6px] pb-[8px] pt-[16px] text-white">
    <img className="block shrink-0" src="/crm-rail-logo.svg" alt="Results Matter" width={28} height={28} />
    <nav className="workspace-nav flex flex-col items-center gap-[6px]" aria-label="Workspace">
      {sections.map(({ path, title, Icon }) => <button key={path} type="button"
        className="flex size-[44px] items-center justify-center gap-[7px] rounded-control border-0 bg-transparent p-0 text-[13px] font-semibold transition-colors hover:bg-[#075985] aria-[current=page]:bg-[#075985] focus-visible:outline-white focus-visible:outline-offset-[-2px]"
        aria-current={current === path ? 'page' : undefined} title={title} onClick={() => onNavigate(path)}>
        <Icon size={22} aria-hidden="true" /><span className="sr-only">{title}</span>
      </button>)}
    </nav>
  </aside>
}

export function WorkspaceHeader({ ownerName, search, onSearch, onOpen, onSignOut, signingOut }: {
  ownerName: string
  search: string
  onSearch?: (value: string) => void
  onOpen: OpenReview
  onSignOut: () => void
  signingOut: boolean
}) {
  return <header className="dashboard-bar sticky top-0 z-[5] grid min-h-[52px] grid-cols-[1fr_minmax(0,384px)_1fr] items-center gap-x-[12px] gap-y-[8px] bg-white px-[20px] py-[8px] shadow-toolbar">
    <span className="workspace-title text-[16px] font-bold text-[#27272a]">RMC Design Feedback</span>
    {onSearch && <SearchField label="Search projects" value={search} onChange={onSearch} />}
    <div className="account col-start-3 flex min-w-0 items-center gap-[7px] justify-self-end text-[13px] font-semibold">
      <Avatar name={ownerName} owner /><span className="truncate">{ownerName}</span>
      <NotificationBell onOpenReview={onOpen} />
      <button className="icon-button account-signout" aria-label="Sign out" data-tooltip="Sign out"
        onClick={onSignOut} disabled={signingOut}>
        <LogOut size={17} aria-hidden="true" />
      </button>
    </div>
  </header>
}
