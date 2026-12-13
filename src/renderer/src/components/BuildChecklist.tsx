/**
 * ROBOT BUILD GUIDE (#436) — the Build panel's guide to a robot (moved from Learn in #1559).
 * =============================================================================
 *
 * Shows ONE next step at the foot of the Build panel: what to do, one line on
 * why, and a button that takes the maker there (switching workspace, opening
 * the right section and ringing the control to use first). Finished steps fold
 * away; "All steps" opens the whole list in place. Once every step is done it
 * shrinks to one "Robot complete" line. The × hides it for the project; the
 * command palette brings it back. Nothing in it is ever disabled. Live
 * steps auto-tick from project state (robot.yml + the linked URDF + the parts
 * library) and re-evaluate whenever those change (`robot.onChanged`,
 * `parts.onChanged`, open-editor edits). Observed steps ("write the app",
 * "run it on the simulator") latch ON when the evidence is seen and also offer
 * a manual checkbox; that record persists per-project in localStorage.
 *
 * All detection logic is pure and lives in {@link ./build-checklist} (unit
 * tested in `test/buildChecklist.test.ts`) — this component only wires it to
 * the live stores.
 */
import { useEffect, useMemo, useState, type JSX } from 'react'
import { useWorkspace } from '../store/workspace'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { isVirtualPort } from '../../../shared/virtual-device'
import { useWorkspaceLayout } from '../store/layout'
import { setVirtualChosen } from '../lib/board-choice'
import { registerPaletteSource } from '../lib/command-palette'
import { dispatchDeviceAction } from './device-bus'
import {
  checklistProgress,
  detectSteps,
  guideVisible,
  latchSticky,
  loadGuideState,
  loadSticky,
  nextStep,
  resolveChecklist,
  saveGuideState,
  saveSticky,
  servoPartKeysOf,
  type BuildSnapshot,
  type BuildStepId,
  type BuildStepState,
  type GuideState,
  type StickyRecord
} from './build-checklist'
import type { RobotDefinition } from '../../../shared/robot'
import './BuildChecklist.css'

/** A step's text, changed by the panel when it knows more (no wired servos yet, say). */
export interface StepOverride {
  hint?: string
  action?: string
}

export interface BuildChecklistProps {
  /** The Build-panel steps: the panel does them in place. */
  onImportShape: () => void
  onAddJoint: () => void
  onConnectServos: () => void
  onSavePose: () => void
  /** Write the poses into motion.py (the Code step), before Code opens. */
  onMakeCode: () => void
  /** Per-step wording the panel knows better. */
  overrides?: Partial<Record<BuildStepId, StepOverride>>
}

export function BuildChecklist({
  onImportShape,
  onAddJoint,
  onConnectServos,
  onSavePose,
  onMakeCode,
  overrides
}: BuildChecklistProps): JSX.Element | null {
  const { switchWorkspace } = useWorkspaceLayout()
  const { currentFolder, openFiles } = useWorkspace()
  const status = useDeviceStatus()

  // ── Live project state ────────────────────────────────────────────────────
  const [def, setDef] = useState<RobotDefinition | null>(null)
  const [robotNonce, setRobotNonce] = useState(0)
  // robot.yml edits arrive from any window (Board View, Robot View, poses).
  useEffect(() => window.api.robot.onChanged(() => setRobotNonce((n) => n + 1)), [])
  useEffect(() => {
    let live = true
    window.api.robot
      .load(currentFolder ?? undefined)
      .then((d) => {
        if (live) setDef(d)
      })
      .catch(() => {
        if (live) setDef(null)
      })
    return () => {
      live = false
    }
  }, [currentFolder, robotNonce])

  // Which library parts are servos (so a placed `sg90` counts as one).
  const [servoKeys, setServoKeys] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => {
    let live = true
    const load = (): void => {
      window.api.parts
        .listLibraries()
        .then((libs) => {
          if (live) setServoKeys(servoPartKeysOf(libs))
        })
        .catch(() => undefined)
    }
    load()
    // `onChanged` is absent on some backends (web) — subscribe when available.
    const off = typeof window.api.parts.onChanged === 'function' ? window.api.parts.onChanged(load) : null
    return () => {
      live = false
      off?.()
    }
  }, [])

  // The linked URDF's text: an OPEN .urdf editor tab wins (live while the user
  // builds, unsaved edits included); otherwise read the project file from disk.
  const openUrdf = useMemo(() => {
    const f = openFiles.find((o) => /\.urdf$/i.test(o.name) || /\.urdf$/i.test(o.path))
    return f?.content ?? null
  }, [openFiles])
  const urdfRel = def?.robot?.urdf ?? null
  const [diskUrdf, setDiskUrdf] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    if (!urdfRel || !currentFolder) {
      setDiskUrdf(null)
      return
    }
    const path = `${currentFolder.replace(/[/\\]$/, '')}/${urdfRel.replace(/^[/\\]/, '')}`
    window.api.fs
      .readFile(path)
      .then((text) => {
        if (live) setDiskUrdf(text)
      })
      .catch(() => {
        if (live) setDiskUrdf(null)
      })
    return () => {
      live = false
    }
  }, [urdfRel, currentFolder, robotNonce])

  // Open Python files (live content) for the "write your robot app" detector.
  const openPython = useMemo(
    () => openFiles.filter((f) => /\.py$/i.test(f.name)).map((f) => ({ name: f.name, content: f.content })),
    [openFiles]
  )

  // ── Detection + the per-project sticky record ─────────────────────────────
  const [sticky, setSticky] = useState<StickyRecord>(() => loadSticky(window.localStorage, null))
  useEffect(() => {
    setSticky(loadSticky(window.localStorage, currentFolder))
  }, [currentFolder])

  const detected = useMemo(() => {
    const snap: BuildSnapshot = {
      def,
      urdfText: openUrdf ?? diskUrdf,
      servoPartKeys: servoKeys,
      openPython,
      simulatorConnected: status.state === 'connected' && isVirtualPort(status.path)
    }
    return detectSteps(snap)
  }, [def, openUrdf, diskUrdf, servoKeys, openPython, status])

  // Latch observed achievements (open a matching .py, connect the simulator).
  useEffect(() => {
    setSticky((cur) => {
      const next = latchSticky(detected, cur)
      if (next !== cur) saveSticky(window.localStorage, currentFolder, next)
      return next
    })
  }, [detected, currentFolder])

  const toggleManual = (id: BuildStepId): void => {
    setSticky((cur) => {
      const next: StickyRecord = { ...cur, [id]: !cur[id] }
      saveSticky(window.localStorage, currentFolder, next)
      return next
    })
  }

  // ── The guide's own state ─────────────────────────────────────────────────
  const [guide, setGuide] = useState<GuideState>(() => loadGuideState(window.localStorage, null))
  useEffect(() => {
    setGuide(loadGuideState(window.localStorage, currentFolder))
  }, [currentFolder])
  const setGuidePersist = (next: GuideState): void => {
    setGuide(next)
    saveGuideState(window.localStorage, currentFolder, next)
  }
  const [listOpen, setListOpen] = useState(false)
  const [showDone, setShowDone] = useState(false)

  // The guide can always come back, from the command palette.
  useEffect(
    () =>
      registerPaletteSource(() => [
        {
          id: 'build.showGuide',
          title: 'Show the robot build guide',
          category: 'Build',
          keywords: ['checklist', 'next step', 'robot', 'steps', 'help'],
          hint: 'The next step for your robot, at the foot of the Build panel',
          run: () => {
            setListOpen(false)
            setGuide('shown')
            saveGuideState(window.localStorage, currentFolder, 'shown')
          }
        }
      ]),
    [currentFolder]
  )

  const items = resolveChecklist(detected, sticky)
  const { done, total } = checklistProgress(items)
  const next = nextStep(items)
  const complete = next === null

  if (!guideVisible(guide, complete)) return null

  /** Take the maker to where a step happens. */
  const go = (id: BuildStepId): void => {
    setListOpen(false)
    switch (id) {
      case 'board':
      case 'servos':
        switchWorkspace('board')
        return
      case 'meshes':
        onImportShape()
        return
      case 'joints':
        onAddJoint()
        return
      case 'bind':
        onConnectServos()
        return
      case 'poses':
        onSavePose()
        return
      case 'code':
        onMakeCode()
        switchWorkspace('code')
        return
      case 'simulate':
        // The guide says "no hardware needed", so pressing it is that choice;
        // a real board that is plugged in still comes first (as on Welcome).
        switchWorkspace('code')
        setVirtualChosen(true)
        requestAnimationFrame(() => window.setTimeout(() => dispatchDeviceAction('run'), 0))
        return
    }
  }

  const hintOf = (s: BuildStepState): string => overrides?.[s.step.id]?.hint ?? s.step.hint
  const actionOf = (s: BuildStepState): string => overrides?.[s.step.id]?.action ?? s.step.action

  const progress = (
    <div className="bguide__segs" role="img" aria-label={`${done} of ${total} steps done`}>
      {items.map((it) => (
        <i key={it.step.id} className={it.done ? 'is-done' : it === next ? 'is-next' : undefined} />
      ))}
    </div>
  )

  if (complete) {
    return (
      <section className="bguide bguide--done" aria-label="Robot build guide">
        <span className="bguide__tick" aria-hidden>
          ✓
        </span>
        <span className="bguide__done-text">Robot complete. You built, posed and ran it.</span>
        <button type="button" className="bguide__link" onClick={() => setGuidePersist('done')}>
          Done
        </button>
      </section>
    )
  }

  const doneItems = items.filter((i) => i.done)
  const row = (it: BuildStepState): JSX.Element => {
    const i = items.indexOf(it)
    const isNext = it === next
    return (
      <li
        key={it.step.id}
        className={`bguide__item${it.done ? ' is-done' : ''}${isNext ? ' is-next' : ''}`}
      >
        <span className="bguide__num" aria-hidden>
          {it.done ? '✓' : i + 1}
        </span>
        <span className="bguide__item-body">
          <span className="bguide__item-title">{it.step.title}</span>
          {isNext ? (
            <span className="bguide__item-hint">{hintOf(it)}</span>
          ) : (
            <span className="bguide__item-where">In {it.step.where}</span>
          )}
          {isNext && (
            <button
              type="button"
              className="bguide__link bguide__item-go"
              onClick={() => go(it.step.id)}
            >
              {actionOf(it)} →
            </button>
          )}
        </span>
        {!isNext && !it.done && (
          <button type="button" className="bguide__link" onClick={() => go(it.step.id)}>
            Go →
          </button>
        )}
        {it.done && it.step.mode === 'observed' && (
          <button
            type="button"
            className="bguide__link bguide__link--quiet"
            onClick={() => toggleManual(it.step.id)}
          >
            Not done
          </button>
        )}
      </li>
    )
  }

  const step = next as BuildStepState
  return (
    <section className="bguide" aria-label="Robot build guide">
      <div className="bguide__top">
        <span className="bguide__kicker">
          Next step · {items.indexOf(step) + 1} of {total}
        </span>
        <button
          type="button"
          className="bguide__link"
          aria-expanded={listOpen}
          onClick={() => setListOpen((o) => !o)}
        >
          {listOpen ? 'Hide steps' : 'All steps'}
        </button>
        <button
          type="button"
          className="bguide__close"
          onClick={() => setGuidePersist('hidden')}
          title="Hide the guide. Bring it back from the command palette: Show the robot build guide."
          aria-label="Hide the build guide"
        >
          ×
        </button>
      </div>
      {listOpen ? (
        <ol className="bguide__list">
          {doneItems.length > 0 && !showDone && (
            <li className="bguide__item is-done">
              <span className="bguide__num" aria-hidden>
                ✓
              </span>
              <span className="bguide__item-body">
                <span className="bguide__item-title">
                  {doneItems.length} {doneItems.length === 1 ? 'step' : 'steps'} done
                </span>
              </span>
              <button type="button" className="bguide__link" onClick={() => setShowDone(true)}>
                Show
              </button>
            </li>
          )}
          {items.filter((it) => showDone || !it.done).map(row)}
        </ol>
      ) : (
        <>
          <p className="bguide__title">{step.step.title}</p>
          <p className="bguide__hint">{hintOf(step)}</p>
          <div className="bguide__row">
            <button type="button" className="bguide__go" onClick={() => go(step.step.id)}>
              {actionOf(step)} →
            </button>
            {step.step.mode === 'observed' && (
              <button
                type="button"
                className="bguide__link bguide__link--quiet"
                onClick={() => toggleManual(step.step.id)}
              >
                I’ve done this
              </button>
            )}
          </div>
        </>
      )}
      {progress}
    </section>
  )
}
