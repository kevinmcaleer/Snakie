import { useEffect, useState } from 'react'
import { FindReplace } from './FindReplace'
import { inPageFind } from '../lib/in-page-find'
import './FindReplace.css'

/**
 * The web build's Find & Replace: the same {@link FindReplace} panel the desktop
 * shows in its own window, floating over the top-right of the editor instead
 * (see `lib/in-page-find.ts`). Asking to open it while it is open puts the
 * caret back in the Find box.
 */
export function FindPanel(): JSX.Element | null {
  const find = inPageFind()
  const [open, setOpen] = useState(find.isOpen())
  // Remounting the panel on every open request focuses and selects the Find box.
  const [key, setKey] = useState(0)

  useEffect(
    () =>
      find.onOpenChange((next) => {
        setOpen(next)
        if (next) setKey((k) => k + 1)
      }),
    [find]
  )

  if (!open) return null
  return (
    <div className="find-panel" role="dialog" aria-label="Find and replace">
      <div className="find-panel__head">
        <span className="find-panel__title">Find and replace</span>
        <button
          type="button"
          className="find-panel__close"
          aria-label="Close find and replace"
          title="Close (Esc)"
          onClick={() => find.close()}
        >
          ×
        </button>
      </div>
      <FindReplace key={key} />
    </div>
  )
}

export default FindPanel
