import { useState } from 'react'
import type { LibrariesApi } from './LibrariesProvider'
import { progressText } from './library-bits'

/**
 * "On your board" (#1456): what the connected board has, without expanding
 * anything. Each library with its version, what it is for (and which part it
 * came from), an Update button when the catalogue has a newer one, Remove, the
 * board's own files, and one row for everything built into the firmware.
 */
export function OnBoardList({
  libs,
  compact = false
}: {
  libs: LibrariesApi
  compact?: boolean
}): JSX.Element {
  const [showBuiltIn, setShowBuiltIn] = useState(false)
  const pkgs = libs.onBoard ?? []
  const reading = libs.connected && libs.onBoard === null

  return (
    <div className={`lib-board${compact ? ' lib-board--compact' : ''}`}>
      {reading && <div className="lib-board__row lib-board__row--muted">Reading the board…</div>}
      {!reading && pkgs.length === 0 && libs.ownFiles.length === 0 && (
        <div className="lib-board__row lib-board__row--muted">
          No libraries in /lib yet. Install one below and it shows here.
        </div>
      )}
      {pkgs.map((p) => {
        const lib = libs.libraryFor(p.name)
        const update = libs.updateFor(p)
        const st = lib ? libs.installs[lib.id] : undefined
        const parts = lib?.parts.map((x) => x.name) ?? []
        return (
          <div key={p.path} className="lib-board__row">
            <span className="lib-board__name">{p.name}</span>
            <span className="lib-board__ver">
              {p.version
                ? update
                  ? `${p.version} → ${update}`
                  : p.version
                : compact
                  ? ''
                  : 'version unknown'}
            </span>
            {!compact && (
              <span className="lib-board__desc">
                {lib?.title ?? lib?.description ?? 'A library you copied to the board'}
                {parts.length > 0 && <b> · for {parts.join(', ')}</b>}
              </span>
            )}
            {compact && parts.length > 0 && (
              <span className="lib-board__for">
                for {parts.length === 1 ? parts[0] : `${parts.length} parts`}
              </span>
            )}
            {!compact && <span className="lib-board__where">/lib</span>}
            {st?.status === 'installing' ? (
              <span className="lib-board__busy">{progressText(st.total, st.done)}</span>
            ) : update && lib ? (
              <button
                type="button"
                className="lib-btn lib-btn--sm lib-btn--soft"
                onClick={() => libs.install(lib)}
              >
                {compact ? 'Update' : `Update to ${update}`}
              </button>
            ) : (
              <button
                type="button"
                className="lib-btn lib-btn--sm lib-btn--quiet"
                onClick={() => void libs.remove(p)}
                title={`Delete ${p.path} from the board`}
              >
                Remove
              </button>
            )}
          </div>
        )
      })}
      {libs.ownFiles.map((f) => (
        <div key={f.path} className="lib-board__row">
          <span className="lib-board__name">{f.name}</span>
          <span className="lib-board__ver">yours</span>
          {!compact && <span className="lib-board__desc">Your own file, on the board</span>}
          {!compact && <span className="lib-board__where">/</span>}
        </div>
      ))}
      {libs.builtIn.length > 0 && (
        <div className="lib-board__row lib-board__row--builtin">
          <span className="lib-board__name lib-board__name--plain">Built in</span>
          <span className="lib-board__desc">
            {showBuiltIn
              ? libs.builtIn.join(', ')
              : `${libs.builtIn.slice(0, compact ? 4 : 8).join(', ')}… ready to import, nothing to install`}
          </span>
          <button
            type="button"
            className="lib-btn lib-btn--sm lib-btn--quiet"
            onClick={() => setShowBuiltIn((v) => !v)}
            aria-expanded={showBuiltIn}
          >
            {showBuiltIn ? 'Show fewer' : `Show all ${libs.builtIn.length}`}
          </button>
        </div>
      )}
    </div>
  )
}

/** The guide card shown in place of the list when no board is connected. */
export function NoBoardGuide({
  libs,
  compact = false
}: {
  libs: LibrariesApi
  compact?: boolean
}): JSX.Element {
  return (
    <div className={`lib-guide${compact ? ' lib-guide--compact' : ''}`}>
      <div className="lib-guide__text">
        <div className="lib-guide__title">No board connected yet</div>
        <p>
          Browse and press Install on anything you like. Snakie installs it as soon as a board
          connects, or right now on the virtual board.
        </p>
      </div>
      <div className="lib-guide__acts">
        <button
          type="button"
          className="lib-btn lib-btn--go lib-btn--lg"
          onClick={libs.connectBoard}
        >
          Connect a board
        </button>
        <button type="button" className="lib-btn lib-btn--lg" onClick={libs.useVirtualBoard}>
          Use the virtual board
        </button>
      </div>
      {libs.waiting.length > 0 && (
        <div className="lib-guide__queue">
          Waiting to install:
          {libs.waiting.map((w) => (
            <button
              key={w.id}
              type="button"
              className="lib-chip lib-chip--queued"
              onClick={() => libs.cancelWaiting(w.id)}
              title={`Don't install ${w.name}`}
              aria-label={`Don't install ${w.name}`}
            >
              {w.name} ✕
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
