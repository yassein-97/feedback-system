import { useRef } from 'react'
import { Archive, ArchiveRestore, Ellipsis, PencilLine, Trash2 } from 'lucide-react'

const menuOption = 'flex w-full items-center gap-[8px] whitespace-nowrap rounded-control border-0 bg-transparent px-[9px] py-[7px] text-left text-[13px] font-medium hover:bg-surface-raised'

export function ProjectRowMenu({ name, archived, onRename, onArchive, onDelete }: {
  name: string
  archived: boolean
  onRename: () => void
  onArchive: () => void
  onDelete: () => void
}) {
  const summary = useRef<HTMLElement>(null)
  const menu = useRef<HTMLDetailsElement>(null)

  function close() {
    if (menu.current) menu.current.open = false
  }

  function choose(action: () => void) {
    close()
    summary.current?.focus()
    action()
  }

  return <details ref={menu} className="project-menu relative"
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) close() }}
    onKeyDown={(event) => {
      if (event.key !== 'Escape' || !event.currentTarget.open) return
      event.preventDefault()
      close()
      summary.current?.focus()
    }}>
    <summary ref={summary} className="icon-button" aria-label={'Project actions for ' + name}>
      <Ellipsis size={18} aria-hidden="true" />
    </summary>
    <div className="project-menu-options absolute right-0 top-[calc(100%+4px)] z-[3] min-w-[165px] rounded-panel border border-line bg-white p-[4px] shadow-float [animation:rmc-appear_.13s_ease-out_both]">
      {!archived && <button type="button" className={menuOption} onClick={() => choose(onRename)}>
        <PencilLine size={15} aria-hidden="true" />Rename landing page
      </button>}
      <button type="button" className={menuOption + ' button-danger hover:bg-danger-soft'} onClick={() => choose(onDelete)}>
        <Trash2 size={15} aria-hidden="true" />Delete Page
      </button>
      <button type="button" className={menuOption} onClick={() => choose(onArchive)}>
        {archived ? <ArchiveRestore size={15} aria-hidden="true" /> : <Archive size={15} aria-hidden="true" />}
        {archived ? 'Restore page' : 'Archive page'}
      </button>
    </div>
  </details>
}
