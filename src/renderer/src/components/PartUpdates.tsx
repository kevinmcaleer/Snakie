import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { parse } from 'yaml'
import type { PartDefinition, PartLibraryWithParts } from '../../../shared/part'
import type { RobotDefinition } from '../../../shared/robot'
import { classifyPartChange, type CreditWhat, type PartChange } from '../../../shared/part-change'
import { CATALOGUE_BASE_URL } from '../../../shared/part-community'
import { partFromYaml } from '../../../shared/part-yaml'
import {
  acceptUpdate,
  keepPinned,
  pendingUpdates,
  pinNames,
  pinUnpinned,
  wiresToCheck,
  withPinnedWiring,
  type PendingUpdate
} from '../../../shared/part-pins'
import { libraryTier } from '../../../shared/part-tier'
import { setPinnedWiring, useCatalogueIndex } from '../lib/catalogue-index'
import './PartUpdates.css'

/**
 * "2 parts in this project have updates" (#1448, epic #1445).
 * =============================================================================
 *
 * Opening a project whose catalogue parts have moved on lists them once, each
 * with what changed in plain words. A change to pins it uses is called out, and
 * until the user takes it the project keeps the wiring it was made with. Nothing
 * here is greyed out: every part offers Update and Keep mine, and Not now hides
 * the list for this visit. Unique `pup__` prefix.
 */

const WHAT_WORDS: Record<CreditWhat, string> = {
  'the part': 'the part',
  photo: 'a new photo',
  'back photo': 'a back photo',
  '3D model': 'a 3D model',
  pinout: 'clearer pin labels',
  'how-to': 'how-to notes',
  driver: 'a driver',
  blocks: 'blocks',
  details: 'better details',
  'size and weight': 'its size and weight'
}

const joinWords = (xs: string[]): string =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`

interface Looked {
  change: PartChange | null
  /** The project's own copy, when its wiring differs from today's. */
  pinned: PartDefinition | null
}

const raw = (ref: string, id: string): string =>
  ref === 'main' ? `${CATALOGUE_BASE_URL}parts/${id}/parts.yml` : CATALOGUE_BASE_URL.replace('/main/', `/${ref}/`) + `parts/${id}/parts.yml`

async function lookUp(u: PendingUpdate): Promise<Looked> {
  if (!u.pinned.commit) return { change: null, pinned: null }
  try {
    const [a, b] = await Promise.all(
      [u.pinned.commit, u.entry.commit ?? 'main'].map((ref) =>
        fetch(raw(ref, u.partId)).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      )
    )
    const change = classifyPartChange(parse(a), parse(b), [], [])
    return { change, pinned: change.kind === 'changing' ? partFromYaml(a) : null }
  } catch {
    return { change: null, pinned: null }
  }
}

export function PartUpdates({
  folder,
  robot,
  ready,
  libraries,
  save,
  commit
}: {
  folder: string | null | undefined
  robot: RobotDefinition
  ready: boolean
  libraries: PartLibraryWithParts[]
  /** Write robot.yml with no undo step (recording pins changes nothing seen). */
  save: (next: RobotDefinition) => void
  /** Write robot.yml as an undoable step (taking an update). */
  commit: (next: RobotDefinition) => void
}): JSX.Element | null {
  const index = useCatalogueIndex()
  const [looked, setLooked] = useState<Record<string, Looked>>({})
  const [hidden, setHidden] = useState(false)
  const [checks, setChecks] = useState<string[]>([])
  const shownFor = useRef<string | null>(null)
  // Today's copies, not the pinned ones the board shows.
  const [current, setCurrent] = useState<PartDefinition[]>([])
  useEffect(() => {
    let live = true
    const load = (): void => {
      void window.api.parts
        .listLibraries()
        .then((libs) => live && setCurrent(libs.flatMap((l) => l.parts)))
        .catch(() => undefined)
    }
    load()
    window.addEventListener('snakie:parts-changed', load)
    return () => {
      live = false
      window.removeEventListener('snakie:parts-changed', load)
    }
  }, [])

  // Record the copy parts placed before pinning existed are using.
  useEffect(() => {
    if (!ready || !index) return
    const next = pinUnpinned(robot, index, (lib) => libraryTier(libraries.find((l) => l.id === lib)) !== 'local')
    if (next) save(next)
  }, [ready, index, robot, libraries, save])

  const pending = useMemo(() => (ready ? pendingUpdates(robot, index) : []), [ready, robot, index])

  // Find out what changed, and keep the project's wiring until it's taken.
  useEffect(() => {
    let live = true
    for (const u of pending) {
      const key = `${u.partId}@${u.entry.hash}`
      if (looked[key]) continue
      void lookUp(u).then((l) => {
        if (!live) return
        setLooked((m) => ({ ...m, [key]: l }))
      })
    }
    return () => {
      live = false
    }
  }, [pending, looked])

  useEffect(() => {
    const keep = new Map<string, PartDefinition>()
    for (const u of pending) {
      const l = looked[`${u.partId}@${u.entry.hash}`]
      const now = current.find((p) => p.id === u.partId)
      if (l?.pinned && now) keep.set(u.partId, withPinnedWiring(now, l.pinned))
    }
    setPinnedWiring(keep)
  }, [pending, looked, current])
  useEffect(() => () => setPinnedWiring(new Map()), [folder])

  // Once per project per visit.
  useEffect(() => {
    if (shownFor.current !== (folder ?? '')) {
      shownFor.current = folder ?? ''
      setHidden(false)
      setChecks([])
    }
  }, [folder])

  // Esc backs out: the list closes for this visit.
  const open = !hidden && (pending.length > 0 || checks.length > 0)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      setHidden(true)
      setChecks([])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const nowDef = (id: string): PartDefinition | undefined => current.find((p) => p.id === id)

  const take = (us: PendingUpdate[]): void => {
    let next = robot
    const toCheck: string[] = []
    for (const u of us) {
      const def = nowDef(u.partId)
      if (def) toCheck.push(...wiresToCheck(robot, u.instances, pinNames(def)))
      next = acceptUpdate(next, u.partId, u.entry)
    }
    commit(next)
    setChecks(toCheck)
  }

  if (checks.length > 0 && !hidden) {
    return (
      <div className="pup__toast" role="status">
        <span>
          <b>Check {checks.length === 1 ? 'this wire' : 'these wires'}:</b> {checks.join(', ')}. The pin{' '}
          {checks.length === 1 ? 'it was on is' : 'they were on are'} now called something else.
        </span>
        <button type="button" className="pup__link" onClick={() => setChecks([])}>
          Done
        </button>
      </div>
    )
  }
  if (hidden || pending.length === 0) return null

  return (
    <div className="pup__scrim" onClick={(e) => e.target === e.currentTarget && setHidden(true)}>
      <section className="pup__sheet" role="dialog" aria-modal="true" aria-labelledby="pup-title">
        <h2 id="pup-title" className="pup__title">
          {pending.length === 1 ? '1 part in this project has an update' : `${pending.length} parts in this project have updates`}
        </h2>
        <p className="pup__sub">Your project keeps the versions it was made with until you choose.</p>
        {pending.map((u) => {
          const l = looked[`${u.partId}@${u.entry.hash}`]
          const def = nowDef(u.partId)
          const adds = (l?.change?.added ?? []).filter((w) => w !== 'the part').map((w) => WHAT_WORDS[w])
          const changing = l?.change?.kind === 'changing'
          const img = def?.imageData ?? (def?.image?.startsWith('http') ? def.image : undefined)
          return (
            <div className="pup__row" key={u.partId}>
              <span className="pup__img">{img ? <img src={img} alt="" /> : <span aria-hidden="true">▢</span>}</span>
              <div>
                <b className="pup__name">{u.entry.name}</b>
                <ul className="pup__what">
                  {l?.change?.held.map((h) => (
                    <li key={h} className="pup__warn">
                      <span aria-hidden="true">⚠ </span>
                      {h}
                    </li>
                  ))}
                  {adds.length > 0 && <li>Adds {joinWords(adds)}.</li>}
                  {l && !changing && l.change && <li>Nothing you wired changes.</li>}
                  {!l && <li>Finding out what changed…</li>}
                  {l && !l.change && <li>Its catalogue copy has changed. Snakie couldn&rsquo;t fetch the details just now.</li>}
                  {u.instances.length > 1 && <li>Used {u.instances.length} times in this project.</li>}
                </ul>
                <div className="pup__acts">
                  <button type="button" className="pup__btn" onClick={() => take([u])}>
                    {changing ? 'Update and show me what to check' : 'Update'}
                  </button>
                  <button type="button" className="pup__link" onClick={() => commit(keepPinned(robot, u.partId, u.entry))}>
                    Keep mine
                  </button>
                </div>
              </div>
            </div>
          )
        })}
        <div className="pup__foot">
          <button type="button" className="pup__link" onClick={() => setHidden(true)}>
            Not now
          </button>
          <button type="button" className="pup__primary" onClick={() => take(pending)}>
            {pending.length === 1 ? 'Update it' : pending.length === 2 ? 'Update both' : `Update all ${pending.length}`}
          </button>
        </div>
      </section>
    </div>
  )
}
