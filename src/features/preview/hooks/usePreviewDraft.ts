import { useCallback, useEffect, useState } from 'react'
import type { Anchor, ReviewContext } from '../../../../shared/review.ts'
import { forgetComment, recoverComment, saveComment } from '../comment-storage.ts'
import type { CommentText, SavedComment } from '../comment-storage.ts'
import type { DraftPlacement, DraftSelection } from '../overlay.ts'
import type { PreviewDraft } from '../types.ts'

export function usePreviewDraft({ canComment, draftScope, reattaching, onReattach }: {
  canComment: boolean; draftScope?: string; reattaching?: boolean
  onReattach: (anchor: Anchor, context?: ReviewContext) => void
}) {
  const [draft, setDraft] = useState<PreviewDraft | null>(null)
  const [placement, setPlacement] = useState<{ id: string; geometry: DraftPlacement }>()
  const [recovered, setRecovered] = useState<SavedComment>()
  const [persistenceError, setPersistenceError] = useState(false)

  useEffect(() => {
    if (!draftScope) return
    let inactive = false
    void recoverComment(draftScope).then((result) => {
      if (!inactive) setRecovered(result)
    }).catch(() => {
      if (!inactive) setPersistenceError(true)
    })
    return () => { inactive = true }
  }, [draftScope])

  const open = useCallback((selection: DraftSelection) => {
    if (!canComment) return
    if (reattaching) {
      onReattach(selection.anchor, selection.context)
      return
    }
    if (!recovered) {
      const id = crypto.randomUUID()
      setDraft((current) => current ?? { id, selection })
    }
  }, [canComment, onReattach, reattaching, recovered])

  const move = useCallback((id: string, geometry: DraftPlacement) => setPlacement({ id, geometry }), [])

  function begin(selection: DraftSelection) {
    setDraft({ id: crypto.randomUUID(), selection })
  }

  function save(content: CommentText) {
    if (!draftScope || !draft) return
    void saveComment(draftScope, { ...content, selection: draft.selection }).catch(() => setPersistenceError(true))
  }

  function discard() {
    setDraft(null)
    setPlacement(undefined)
    setRecovered(undefined)
    if (draftScope) void forgetComment(draftScope).catch(() => setPersistenceError(true))
  }

  return {
    active: canComment ? draft : null, recovered, persistenceError,
    placement: placement && placement.id === draft?.id ? placement.geometry : undefined,
    open, move, begin, save, discard,
  }
}
