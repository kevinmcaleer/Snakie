import {
  CATEGORY_LABELS,
  ORIGIN_LABELS,
  compatibility,
  type BoardCaps,
  type Library
} from '../../../../shared/libraries/catalogue'
import type { LibrariesApi } from './LibrariesProvider'

/**
 * Small pieces the side panel, the catalogue cards and the peek share, so a
 * library looks and behaves the same wherever it appears (#1453).
 */

/** The chips under a library: its part(s), instrument, source and fit. */
export function LibraryChips({
  lib,
  board,
  compact = false
}: {
  lib: Library
  board: BoardCaps | null
  compact?: boolean
}): JSX.Element {
  const fit = compatibility(lib, board)
  return (
    <div className="lib-chips">
      {lib.parts.slice(0, compact ? 1 : 2).map((p) => (
        <span
          key={`${p.libraryId}/${p.partId}`}
          className="lib-chip lib-chip--part"
          title={`The driver for the ${p.name}`}
        >
          {p.image && <img src={p.image} alt="" />}
          For {p.name}
        </span>
      ))}
      {lib.parts.length > (compact ? 1 : 2) && (
        <span className="lib-chip">+{lib.parts.length - (compact ? 1 : 2)} parts</span>
      )}
      {lib.instrument && <span className="lib-chip lib-chip--info">{lib.instrument}</span>}
      {!compact && lib.parts.length === 0 && (
        <span className="lib-chip">
          {lib.pick && lib.origin !== 'instrument' ? 'Snakie pick' : ORIGIN_LABELS[lib.origin]}
        </span>
      )}
      <span className={`lib-chip lib-chip--${fit.tone}`}>
        {fit.tone === 'ok' ? '✓ ' : ''}
        {fit.text}
      </span>
    </div>
  )
}

/** "2 of 3 files" */
export function progressText(total?: number, done?: number): string {
  if (!total) return 'Installing…'
  return `Installing… ${Math.min(done ?? 0, total)} of ${total} file${total === 1 ? '' : 's'}`
}

/**
 * The action at the foot of a card. Never disabled: with no board it queues
 * the install and says so; while installing it shows progress instead of a
 * button; on the board it offers Remove (or Update).
 */
export function LibraryAction({
  lib,
  libs,
  size = 'sm'
}: {
  lib: Library
  libs: LibrariesApi
  size?: 'sm' | 'lg'
}): JSX.Element {
  const st = libs.installs[lib.id]
  const waiting = libs.waiting.some((w) => w.id === lib.id)
  const pkg = libs.onBoard?.find((p) => p.name.toLowerCase() === lib.id)
  const builtIn = libs.builtIn.some((b) => b.toLowerCase() === lib.id)
  const btn = `lib-btn${size === 'lg' ? ' lib-btn--lg' : ' lib-btn--sm'}`

  if (st?.status === 'installing') {
    const pct = st.total ? Math.round(((st.done ?? 0) / st.total) * 100) : 12
    return (
      <div className="lib-progress" role="status">
        <span className="lib-progress__bar" aria-hidden="true">
          <i style={{ width: `${Math.max(8, pct)}%` }} />
        </span>
        <span className="lib-progress__text">{progressText(st.total, st.done)}</span>
      </div>
    )
  }
  if (waiting) {
    return (
      <div className="lib-foot">
        <span className="lib-chip">Installs when a board connects</span>
        <span className="lib-grow" />
        <button
          type="button"
          className={`${btn} lib-btn--quiet`}
          onClick={() => libs.cancelWaiting(lib.id)}
        >
          Cancel
        </button>
      </div>
    )
  }
  if (builtIn && !pkg) {
    return (
      <div className="lib-foot">
        <span className="lib-chip lib-chip--ok">✓ Built into your board</span>
      </div>
    )
  }
  if (pkg || st?.status === 'done') {
    const update = pkg ? libs.updateFor(pkg) : null
    return (
      <div className="lib-foot">
        {update ? (
          <button
            type="button"
            className={`${btn} lib-btn--soft`}
            onClick={() => libs.install(lib)}
          >
            Update to {update}
          </button>
        ) : (
          <span className="lib-chip lib-chip--ok">✓ On your board</span>
        )}
        <span className="lib-grow" />
        {pkg && (
          <button
            type="button"
            className={`${btn} lib-btn--quiet`}
            onClick={() => void libs.remove(pkg)}
          >
            Remove
          </button>
        )}
      </div>
    )
  }
  const board = libs.board?.short
  return (
    <div className="lib-foot">
      <button
        type="button"
        className={`${btn} ${size === 'lg' ? 'lib-btn--go' : 'lib-btn--soft'}`}
        onClick={() => libs.install(lib)}
        title={
          libs.connected
            ? `Put ${lib.name} on the board`
            : `Snakie installs ${lib.name} as soon as a board connects`
        }
      >
        {st?.status === 'error'
          ? 'Try again'
          : size === 'lg' && board
            ? `Install on ${board}`
            : 'Install'}
      </button>
      {st?.status === 'error' && st.message && <span className="lib-error">{st.message}</span>}
    </div>
  )
}

export function categoryLabel(lib: Library): string {
  return CATEGORY_LABELS[lib.category]
}
