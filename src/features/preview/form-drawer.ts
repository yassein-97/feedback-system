const drawerTrigger = 'a.side_form, button.side_form'

const drawerStyles = `
  dialog {
    position: fixed; inset: 0 0 0 auto; box-sizing: border-box;
    width: min(100%, 560px); height: 100%; max-width: none; max-height: none; margin: 0; padding: 0;
    border: 0; background: #fff; color: #18181b; box-shadow: -8px 0 24px #18181b30;
    font: 14px/1.4 system-ui, sans-serif; overflow: auto; overscroll-behavior: contain;
  }
  dialog[open] { animation: form-drawer-in 180ms ease-out; }
  @keyframes form-drawer-in { from { transform: translateX(100%); } }
  @media (prefers-reduced-motion: reduce) { dialog[open] { animation: none; } }
  dialog::backdrop { background: rgb(24 24 27 / 50%); }
  header {
    position: sticky; top: 0; z-index: 1; display: flex; gap: 12px; align-items: center;
    justify-content: space-between; padding: 4px 12px; background: #fff; border-bottom: 1px solid #ddd;
  }
  strong { overflow-wrap: anywhere; }
  button {
    flex: none; min-width: 44px; min-height: 44px; border: 1px solid #ddd; border-radius: 6px;
    background: #fff; color: inherit; font: 24px/1 system-ui, sans-serif; cursor: pointer;
  }
  iframe { display: block; width: 100%; min-height: 480px; border: 0; }
`

export function attachFormDrawer(doc: Document) {
  const frames = [...doc.querySelectorAll<HTMLIFrameElement>('iframe[data-review-form-frame]')]
  if (!frames.length || !doc.querySelector(drawerTrigger)) return

  const host = doc.createElement('div')
  const shadow = host.attachShadow({ mode: 'open' })
  const style = doc.createElement('style')
  style.textContent = drawerStyles
  const dialog = doc.createElement('dialog')
  const header = doc.createElement('header')
  const title = doc.createElement('strong')
  const dismiss = doc.createElement('button')
  dismiss.type = 'button'
  dismiss.textContent = '×'
  dismiss.setAttribute('aria-label', 'Close form')
  header.append(title, dismiss)
  dialog.append(header)
  shadow.append(style, dialog)
  doc.body.append(host)

  let opener: HTMLElement | undefined
  let displayed: HTMLIFrameElement | undefined

  function sourceFor(trigger: HTMLElement) {
    const targetId = trigger.getAttribute('aria-controls') || (trigger as HTMLAnchorElement).hash?.slice(1)
    const target = targetId && doc.getElementById(targetId)
    const referenced = target ? frames.filter((frame) => target.contains(frame)) : []
    const candidates = referenced.length ? referenced : frames
    // An unqualified trigger can reuse duplicate instances of the same form.
    if (candidates.every((frame) => frame.src === candidates[0].src)) return candidates[0]
  }

  function show(event: MouseEvent) {
    const trigger = (event.target as Element | null)?.closest?.<HTMLElement>(drawerTrigger)
    if (!trigger || event.defaultPrevented || dialog.open) return
    const source = sourceFor(trigger)
    if (!source) return

    event.preventDefault()
    if (displayed !== source) {
      dialog.querySelector('iframe')?.remove()
      // Keep the normalized URL, sandbox, referrer policy, and inert state set by the snapshot.
      const frame = source.cloneNode(false) as HTMLIFrameElement
      frame.removeAttribute('id')
      frame.loading = 'eager'
      frame.style.width = '100%'
      const height = source.getBoundingClientRect().height
      if (height > 0) frame.style.minHeight = Math.max(480, Math.ceil(height)) + 'px'
      dialog.append(frame)
      title.textContent = source.title
      dialog.setAttribute('aria-label', source.title)
      displayed = source
    }
    opener = trigger
    dialog.showModal()
    dialog.scrollTop = 0
    dismiss.focus()
  }

  dismiss.addEventListener('click', () => dialog.close())
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return
    const { left, right, top, bottom } = dialog.getBoundingClientRect()
    if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) dialog.close()
  })
  dialog.addEventListener('close', () => {
    if (dialog.open) return
    opener?.focus()
    opener = undefined
  })
  doc.addEventListener('click', show)

  return {
    close() {
      if (!dialog.open) return
      opener = undefined
      dialog.close()
    },
    dispose() {
      doc.removeEventListener('click', show)
      host.remove()
    },
  }
}
