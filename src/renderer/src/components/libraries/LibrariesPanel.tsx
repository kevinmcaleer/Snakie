import { useState } from 'react'
import { useLibraries } from './LibrariesProvider'
import { LibraryAction } from './library-bits'
import { NoBoardGuide, OnBoardList } from './OnBoardList'
import '../catalogue-tokens.css'
import './libraries.css'

/**
 * THE LIBRARIES SIDE PANEL (#1453, Kev's pick A)
 * =============================================================================
 *
 * Short on purpose: what is on the board (with Update buttons), what the
 * project's parts need, a few popular libraries, and "Browse all", which opens
 * the full catalogue over the app the way Parts does. You can see what's on the
 * board while you code. The search box opens the catalogue with what you typed.
 */
export function LibrariesPanel(): JSX.Element {
  const libs = useLibraries()
  const [query, setQuery] = useState('')
  if (!libs) return <div className="lib-panel" />

  const updates = (libs.onBoard ?? []).filter((p) => libs.updateFor(p)).length
  const needed = libs.forParts.filter((l) => !libs.isOnBoard(l))
  const popular = libs.catalogue.filter((l) => l.popular && !libs.isOnBoard(l)).slice(0, 5)

  return (
    <div className="lib-panel">
      <div className="lib-panel__head">
        <h2>Libraries</h2>
        <span className="lib-grow" />
        <span className="lib-panel__board">
          {libs.connected
            ? (libs.board?.short ?? (libs.virtual ? 'Virtual board' : 'Board connected'))
            : 'No board yet'}
        </span>
      </div>
      <form
        className="lib-panel__search"
        onSubmit={(e) => {
          e.preventDefault()
          libs.openCatalog({ query })
        }}
      >
        <input
          type="search"
          value={query}
          placeholder="Search libraries…"
          aria-label="Search libraries"
          onChange={(e) => setQuery(e.target.value)}
        />
      </form>

      <h4 className="lib-panel__h">
        On your board
        <span className="lib-grow" />
        {updates > 0 && (
          <span className="lib-upd">{updates === 1 ? '1 update' : `${updates} updates`}</span>
        )}
      </h4>
      {libs.connected ? <OnBoardList libs={libs} compact /> : <NoBoardGuide libs={libs} compact />}

      {needed.length > 0 && (
        <>
          <h4 className="lib-panel__h">Your parts need</h4>
          {needed.map((lib) => (
            <div key={lib.id} className="lib-panel__row">
              {lib.parts[0]?.image && (
                <img className="lib-panel__thumb" src={lib.parts[0].image} alt="" />
              )}
              <span className="lib-panel__name">{lib.name}</span>
              {lib.parts[0] && <span className="lib-panel__for">for {lib.parts[0].name}</span>}
              <span className="lib-grow" />
              <LibraryAction lib={lib} libs={libs} />
            </div>
          ))}
        </>
      )}

      {popular.length > 0 && (
        <>
          <h4 className="lib-panel__h">Popular</h4>
          {popular.map((lib) => (
            <div key={lib.id} className="lib-panel__row">
              <button
                type="button"
                className="lib-panel__name lib-panel__name--link"
                onClick={() => libs.openCatalog({ focus: lib.id })}
                title={lib.description}
              >
                {lib.name}
              </button>
              <span className="lib-grow" />
              <LibraryAction lib={lib} libs={libs} />
            </div>
          ))}
        </>
      )}

      <div className="lib-panel__browse">
        <button
          type="button"
          className="lib-btn lib-btn--lg lib-panel__all"
          onClick={() => libs.openCatalog()}
        >
          Browse all {libs.catalogue.length} libraries
        </button>
        <p className="lib-panel__note">
          Libraries are also called packages or modules: code you put on the board so your program
          can <code>import</code> it.
        </p>
      </div>
    </div>
  )
}
