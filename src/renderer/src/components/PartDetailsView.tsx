import { type CSSProperties, useMemo, useState, type JSX } from 'react'
import { runsMicroPython, WIRING_ONLY } from '../../../shared/part-community'
import { PartTierChip } from './PartTierChip'
import { TIER_COPY, type PartTier } from '../../../shared/part-tier'
import { Markdown } from './Markdown'
import { PartPreview } from './PartPreview'
import { HelpFinish } from './PartContribute'
import { partCompleteness, type CompletenessItemId } from '../../../shared/part-completeness'
import {
  partCodeExample,
  partCodeModule,
  partGlance,
  partPlugs,
  partDetailSections,
  partDocLinks,
  partDriverRows,
  partHelpBody,
  partSpecRows,
  partTagList,
  resolveSuggestedModules,
  type PartDetailSection
} from './part-details'
import type { PartDefinition } from '../../../shared/part'
import { worksWith } from '../../../shared/part-works-with'
import { entryFor, useCatalogueIndex, whenText } from '../lib/catalogue-index'
import { useGithub } from './PartContribute'
import { CreditLine, isMaintainer, MakeVerified, PartSends, WorksWith } from './PartCatalogueBits'
import './catalogue-tokens.css'
import './PartDetailsView.css'

/**
 * THE PART PAGE (#748) — stage three of grid → peek → full page.
 * =============================================================================
 *
 * Opened from a card's hover disclosure in the full-screen catalog, closed from
 * the ✕ top right. It is a DETOUR, not a navigation: it renders over the grid,
 * which stays mounted behind it, so closing restores the selection, the filters
 * and even the scroll position without any of them being saved or restored.
 *
 * A reading surface. The one action it carries is the catalog's own — tick this
 * part into the selection — so a decision made here doesn't cost a hunt back
 * through the grid for the card. Authoring (edit / duplicate / promote / reset to
 * bundled) stays in the docked Parts panel, where the part you are working on is.
 *
 * Everything it SHOWS is decided by `part-details.ts` — which sections exist, in
 * what order, and whether the 3-D tab can be offered at all — so those rules are
 * unit-tested rather than asserted by eye. Unique `pdt__` BEM prefix.
 */

export interface PartDetailsViewProps {
  libraryId: string
  part: PartDefinition
  /** Whether the part is ticked in the catalog's selection. */
  selected: boolean
  /** Tick / untick it — the catalog's own toggle, so the count stays honest. */
  onToggleSelected: () => void
  /** Back to the grid. */
  onClose: () => void
  /**
   * Where the view should appear to grow FROM: the centre of the disclosure
   * that opened it, in pixels relative to the catalog panel. Absent (a keyboard
   * open, or a caller that doesn't track it) simply means no animation, rather
   * than one that flies in from an arbitrary corner.
   */
  origin?: { x: number; y: number } | null
  /** Play the closing animation. The caller keeps this mounted until it hears
   *  {@link onClosed} — unmounting on the click would leave nothing to animate. */
  closing?: boolean
  /** The shrink has finished; safe to unmount. */
  onClosed?: () => void
  /** How far to trust the part (#1440). Absent ⇒ no trust line. */
  tier?: PartTier
  /**
   * Invite the reader to add what the part is missing (a 3-D model, the back
   * photo, pin names…), each answered in place. Off ⇒ the gaps aren't mentioned.
   */
  invites?: boolean
  /** Open with this missing detail's form already open (from the shelf). */
  openInvite?: CompletenessItemId | null
  /** Desktop only: finish it in your own copy in the part editor. */
  onEditCopy?: () => void
  /** Put just this part in the project now (#1449). Absent ⇒ picks only. */
  onAddNow?: () => void
}

export function PartDetailsView({
  libraryId,
  part,
  selected,
  onToggleSelected,
  onClose,
  origin,
  closing,
  onClosed,
  tier,
  invites,
  openInvite,
  onEditCopy,
  onAddNow
}: PartDetailsViewProps): JSX.Element {
  const sections = useMemo(() => partDetailSections(part), [part])
  const glance = useMemo(() => partGlance(part), [part])
  const plugs = useMemo(() => partPlugs(part), [part])
  const example = useMemo(() => partCodeExample(part), [part])
  const score = useMemo(() => partCompleteness(part), [part])
  const missingModel = score.missing.some((m) => m.id === 'model-3d')
  const [inviteOpen, setInviteOpen] = useState<CompletenessItemId | null>(openInvite ?? null)
  const subtitle = [part.family, part.manufacturer, part.partNumber].filter(Boolean).join(' · ')
  const has = (id: PartDetailSection): boolean => sections.includes(id)
  const showCode = has('drivers') || !!example
  const sheet = has('specs') || has('tags') || has('links')
  // The shared catalogue's view of this part (#1445): credits, badges, use
  // count, version. Only for parts that come from it, never a local copy.
  const index = useCatalogueIndex()
  const entry = tier && tier !== 'local' ? entryFor(index, part.id) : null
  const boards = entry?.worksWith ?? worksWith(part)
  const facts = entry?.usedIn
    ? [...glance.slice(0, 2), { label: entry.usedIn === 1 ? 'project uses it' : 'projects use it', value: String(entry.usedIn) }, ...glance.slice(3)]
    : glance
  const updated = whenText(entry?.updated)
  const version = [part.version && `Version ${part.version}`, updated && `updated ${updated}`].filter(Boolean).join(' · ')
  const [improve, setImprove] = useState(false)
  const gh = useGithub()

  return (
    <section
      className={`pdt${closing ? ' is-closing' : origin ? ' is-growing' : ''}`}
      // Only the ROOT's own animation counts: children animate too (the coin
      // flip, the tabs), and their events bubble up here.
      onAnimationEnd={(e) => {
        if (closing && e.target === e.currentTarget) onClosed?.()
      }}
      // The origin rides in as custom properties so the keyframes stay in CSS —
      // only the ONE number that can't be known until the click is passed in.
      style={
        origin
          ? ({ '--pdt-ox': `${origin.x}px`, '--pdt-oy': `${origin.y}px` } as CSSProperties)
          : undefined
      }
      aria-label={`${part.name} details`}
    >
      <header className="pdt__head">
        <button
          type="button"
          className="pdt__back"
          onClick={onClose}
          title="Back to the parts (Esc)"
        >
          ← Parts
        </button>
        <span className="pdt__crumb">
          {part.family && <>{part.family} › </>}
          <b>{part.name}</b>
        </span>
        <span className="pdt__spacer" />
        <span className="pdt__esc">
          <kbd>Esc</kbd> back to parts
        </span>
        <button
          type="button"
          className="pdt__close"
          onClick={onClose}
          aria-label="Close part details"
          title="Back to the catalog (Esc)"
        >
          ✕
        </button>
      </header>

      <div className="pdt__scroll">
        <div className="pdt__hero">
          <div className="pdt__stage-col">
            {/* The stage itself is shared with the Board Finder (#934), so a board
                is turned over and read the same way wherever you meet it. */}
            <PartPreview
              part={part}
              libraryId={libraryId}
              pinout
              onAddModel={invites && missingModel ? () => setInviteOpen('model-3d') : undefined}
            />
          </div>

          <div className="pdt__info">
            <p className="pdt__meta">
              {tier && <PartTierChip tier={tier} />}
              {subtitle && <span className="pdt__sub">{subtitle}</span>}
            </p>
            <h2 className="pdt__title">{part.name}</h2>
            <CreditLine credits={entry?.credits} />
            {part.description && <p className="pdt__lede">{part.description}</p>}
            {facts.length > 0 && (
              <div className="pdt__glance">
                {facts.map((g) => (
                  <div className="pdt__fact" key={g.label}>
                    <b>{g.value}</b>
                    <span>{g.label}</span>
                  </div>
                ))}
              </div>
            )}
            {plugs.length > 0 && (
              <p className="pdt__plugs">
                <span className="pdt__plugs-lab">Plugs in with</span>
                {plugs.map((p) => (
                  <span className="pdt__plug" key={p}>
                    {p}
                  </span>
                ))}
              </p>
            )}
            <WorksWith ids={boards} />
            {!runsMicroPython(part) && <p className="pdt__note">{WIRING_ONLY}</p>}
            <div className="pdt__ctas">
              {onAddNow && (
                <button type="button" className="pdt__select" onClick={onAddNow} title="Put it on the breadboard now">
                  + Add to my project
                </button>
              )}
              <button
                type="button"
                className={onAddNow ? `pdt__pick${selected ? ' is-on' : ''}` : `pdt__select${selected ? ' is-on' : ''}`}
                onClick={onToggleSelected}
                aria-pressed={selected}
                title={selected ? 'Take it out of your picks' : 'Add it to your picks at the top, to add several at once'}
              >
                {selected ? '✓ Picked' : onAddNow ? 'Pick' : '+ Add'}
              </button>
              {invites && tier !== 'local' && (
                <button
                  type="button"
                  className="pdt__pick"
                  aria-expanded={improve}
                  onClick={() => {
                    setImprove(true)
                    requestAnimationFrame(() =>
                      document.getElementById('help-finish')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
                    )
                  }}
                >
                  Improve this part
                </button>
              )}
              {tier && !entry && <span className="pdt__trust">{TIER_COPY[tier].explain}</span>}
            </div>
            {entry && (
              <p className="pdt__ver">
                {version ? `${version}. ` : ''}
                {TIER_COPY[entry.tier].explain}
              </p>
            )}
            {entry && isMaintainer(gh.status) && entry.tier === 'community' && (
              <MakeVerified partId={entry.id} entry={entry} />
            )}
            {entry && <PartSends partId={entry.id} credits={entry.credits} gh={gh.status} />}
            {invites && (
              <HelpFinish
                part={part}
                score={score}
                open={inviteOpen}
                onOpen={setInviteOpen}
                onEditCopy={onEditCopy}
                improve={improve}
              />
            )}
          </div>
        </div>

        <div className="pdt__more">
          {showCode && (
            <div className="pdt__panel">
              <h3 className="pdt__panel-head">Code it</h3>
              {example && <pre className="pdt__example">{example}</pre>}
              {has('drivers') && <Section id="drivers" part={part} />}
            </div>
          )}
          {has('help') && <Section id="help" part={part} />}
          {has('works-with') && <Section id="works-with" part={part} />}
          {sheet && (
            <details className="pdt__panel pdt__sheet">
              <summary className="pdt__panel-head">Full spec sheet</summary>
              {has('specs') && <Section id="specs" part={part} />}
              {has('tags') && <Section id="tags" part={part} />}
              {has('links') && <Section id="links" part={part} />}
            </details>
          )}
        </div>
      </div>
    </section>
  )
}

/** One panel of the info column. Which panels exist — and their order — is decided
 *  (and tested) by `partDetailSections`; this only says how each one looks. */
function Section({
  id,
  part
}: {
  id: PartDetailSection
  part: PartDefinition
}): JSX.Element | null {
  switch (id) {
    case 'specs':
      return (
        <div className="pdt__sub-panel">
          <dl className="pdt__specs">
            {partSpecRows(part).map((row) => (
              <div className="pdt__spec" key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )
    case 'tags':
      return (
        <div className="pdt__sub-panel">
          <div className="pdt__tags">
            {partTagList(part).map((t) => (
              <span className="pdt__tag" key={t}>
                {t}
              </span>
            ))}
          </div>
        </div>
      )
    case 'drivers': {
      const rows = partDriverRows(part)
      const mod = partCodeModule(part)
      return (
        <div className="pdt__sub-panel">
          {mod && (
            <p className="pdt__import">
              Imported as <code className="pdt__code">{mod}</code>
            </p>
          )}
          {rows.length > 0 && (
            <ul className="pdt__drivers">
              {rows.map((d) => (
                <li className="pdt__driver" key={d.key}>
                  <span className="pdt__driver-name">{d.label}</span>
                  <span className={`pdt__driver-how pdt__driver-how--${d.method}`}>{d.method}</span>
                  <span className="pdt__driver-sum">{d.summary}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )
    }
    case 'works-with':
      return (
        <div className="pdt__panel">
          <h3 className="pdt__panel-head">Works well with</h3>
          {/* Listed, not installed: the catalog is where a part is CHOSEN. Pushing
              a driver onto the board from here would install for a part that isn't
              in the project yet — the docked panel's "Works with" does that, on a
              part you already have. */}
          <ul className="pdt__works">
            {resolveSuggestedModules(part).map(({ module, unlocks }) => (
              <li className="pdt__work" key={module.id}>
                <span className="pdt__work-name">{module.name}</span>
                <span className="pdt__work-unlocks">{unlocks}</span>
              </li>
            ))}
          </ul>
        </div>
      )
    case 'links':
      return (
        <div className="pdt__sub-panel">
          <ul className="pdt__links">
            {partDocLinks(part).map((l) => (
              <li key={l.href}>
                <a
                  className="pdt__link"
                  href={l.href}
                  onClick={(e) => {
                    // Open in the user's real browser, never in the renderer.
                    e.preventDefault()
                    void window.api?.openExternal?.(l.href).catch(() => undefined)
                  }}
                >
                  {l.label} ↗
                </a>
              </li>
            ))}
          </ul>
        </div>
      )
    case 'help':
      return (
        <div className="pdt__panel pdt__panel--help">
          <h3 className="pdt__panel-head">Good to know</h3>
          <Markdown source={partHelpBody(part)} className="pdt__md" />
        </div>
      )
    default:
      return null
  }
}
