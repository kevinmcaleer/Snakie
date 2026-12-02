import { useInstrumentHandoff } from './instrument-handoff'
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { InstrumentWindow, PhosphorScreen, type FloatProps } from './InstrumentWindow'
import { type InstrumentDef } from './instruments-registry'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { useTelemetryStream } from './instrument-telemetry-subscribe'
import type { Telemetry } from './instrument-telemetry'
import {
  buildI2cGrid,
  formatI2cAddr,
  i2cAddressesFrom,
  type I2cGridModel
} from './scanner-logic'
import { i2cOptions, i2cBuses, sdaOptions, sclOptions, type I2cOption, type I2cPad } from './i2c-pins'
import { hexAddr, knownDevicesFor, partsForAddress } from './i2c-known-devices'
import { addPartsToProject } from './project-parts'
import { useBoards } from './use-boards'
import { delScratch } from '../../../shared/device-scratch'
import type { BoardDefinition } from '../../../shared/board'
import type { PartDefinition, PartLibraryWithParts } from '../../../preload/index.d'
import './I2cDetectInstrument.css'

/**
 * I²C DETECT (#121 / #165) — the classic `i2cdetect` 8×16 address grid as a dock
 * instrument.
 * =============================================================================
 *
 * The user picks the **bus + SDA + SCL** from dropdowns of the connected board's
 * valid I²C pins (#165 — invalid combos can't be chosen; see {@link ./i2c-pins}),
 * then SCAN runs a one-shot probe on the board over `device.exec`: it builds a
 * `machine.I2C` on those pins, scans, and prints the responding addresses, which
 * we parse into the grid. Works on demand — no running program needed — and the
 * address → cell maths still lives in the unit-tested {@link ./scanner-logic}.
 */

/** Sweep-playback speed (#218): ms per grid cell (128 cells ≈ 1.2 s total). */
const SWEEP_MS_PER_CELL = 9

/**
 * The pads a board exposes, WITH any I²C role it declares (#701).
 *
 * Passing whole pads rather than bare GPIO numbers is the fix: the board names its
 * own I²C pins, and throwing that away left the options re-derived from the GPIO
 * number — an RP2040 rule that cannot produce a XIAO ESP32-S3's GPIO5/GPIO6.
 */
function boardPads(boards: BoardDefinition[], boardId: string | null): I2cPad[] {
  const def = boards.find((b) => b.id === boardId) ?? boards[0]
  return (def?.headers ?? [])
    .flatMap((h) => h.pins)
    .filter((p) => typeof p.gpio === 'number')
    .map((p) => ({ gpio: p.gpio, i2c: p.i2c, i2cBus: p.i2cBus }))
}

/** The SCAN exec snippet: build I²C on the chosen pins, print the addresses. */
function scanSnippet(bus: number, sda: number, scl: number): string {
  return [
    'from machine import I2C, Pin',
    'try:',
    `    _snk_b = I2C(${bus}, sda=Pin(${sda}), scl=Pin(${scl}))`,
    "    print('SNKI2C ' + ' '.join('%02x' % a for a in _snk_b.scan()))",
    'except Exception as e:',
    "    print('SNKI2CERR ' + repr(e))",
    // The scan's own bus object, unbound again — it held the peripheral and
    // showed up in Inspect as if the user had made it (#798).
    delScratch('_snk_b')
  ].join('\n')
}

export interface I2cDetectInstrumentProps {
  def: InstrumentDef
  onClose?: () => void
  docked?: boolean
  onToggleDock?: () => void
  float?: FloatProps
}

export function I2cDetectInstrument({
  def,
  onClose,
  docked = true,
  onToggleDock,
  float
}: I2cDetectInstrumentProps): JSX.Element {
  const status = useDeviceStatus()
  const connected = status.state === 'connected'
  // Boards sourced from the installed parts libraries (#52).
  const boards = useBoards()

  // Valid I²C combos for the selected board (the board picker persists its id).
  let boardId: string | null = null
  try {
    boardId = window.localStorage.getItem('snakie.board.id')
  } catch {
    boardId = null
  }
  const opts = i2cOptions(boardPads(boards, boardId))
  const buses = i2cBuses(opts)

  const [sel, setSel] = useState<I2cOption>(() => opts[0] ?? { bus: 0, sda: 0, scl: 1 })
  const [grid, setGrid] = useState<I2cGridModel | undefined>(undefined)
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const pickBus = (bus: number): void => {
    const first = opts.find((o) => o.bus === bus)
    if (first) setSel(first)
  }
  const pickSda = (sda: number): void => {
    const first = opts.find((o) => o.bus === sel.bus && o.sda === sda)
    if (first) setSel(first)
  }
  const pickScl = (scl: number): void => {
    const match = opts.find((o) => o.bus === sel.bus && o.sda === sel.sda && o.scl === scl)
    if (match) setSel(match)
  }

  // Scan-sweep playback (#218): after the (fast, one-shot) device scan returns,
  // a cursor sweeps the grid cell-by-cell; detected addresses "ping" with a
  // water-ripple as the cursor crosses them. `sweep` is the cursor's flat cell
  // index (0..127), or null when idle/complete. `scanSeq` keys the grid per scan
  // so the ripple animations replay on a re-scan.
  const [sweep, setSweep] = useState<number | null>(null)
  const [scanSeq, setScanSeq] = useState(0)
  useEffect(() => {
    if (sweep === null) return
    const id = window.setInterval(() => {
      setSweep((s) => (s === null || s >= 8 * 16 ? null : s + 1))
    }, SWEEP_MS_PER_CELL)
    return () => window.clearInterval(id)
  }, [sweep === null]) // eslint-disable-line react-hooks/exhaustive-deps -- restart only on idle↔sweeping flips

  /**
   * Put a set of addresses on the grid, from wherever they came.
   *
   * Lifted out of the button's handler so the two scan paths render the same
   * way (#1067): there is no sense in a program's scan looking different from
   * a button's, and there was every chance of them drifting while they were
   * two copies.
   */
  const showAddresses = useCallback((addrs: readonly number[]): void => {
    setGrid(buildI2cGrid([...addrs]))
    setScanSeq((n) => n + 1)
    // Play the sweep — unless the user prefers reduced motion (show at once).
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    setSweep(reduce ? null : 0)
  }, [])

  /**
   * A SCAN FROM THE RUNNING PROGRAM (#1067).
   *
   * `inst.i2c_scan(bus)` prints `SNK I2C <addr> …`, and that has always been
   * parsed — into nothing. This panel had one scan path, its own button, firing
   * a different sentinel over `device.exec`; so a learner who dragged out the
   * I²C block, watched this window open by itself and pressed Run was shown an
   * empty grid still asking them to pick pins and press SCAN.
   *
   * The button stays: it is the answer when there is no program (#218). This is
   * the answer when there is one.
   *
   * The telemetry carries ADDRESSES ONLY, not the pins they were found on, so
   * the dropdowns above the grid are left alone rather than guessing. The grid
   * answers "what is on the bus?", which is the question being asked.
   */
  useTelemetryStream(
    useCallback(
      (reading: Telemetry) => {
        if (reading.kind !== 'i2c') return
        setError(null)
        showAddresses(i2cAddressesFrom(reading.addrs))
      },
      [showAddresses]
    )
  )

  // One-shot scan on the chosen pins (no running program needed).
  const scan = useCallback(async () => {
    if (!connected) return
    setError(null)
    setScanning(true)
    try {
      const res = await window.api.device.exec(scanSnippet(sel.bus, sel.sda, sel.scl))
      const out = `${res.stdout ?? ''}\n${res.stderr ?? ''}`
      const okLine = out.split('\n').find((l) => l.startsWith('SNKI2C '))
      const errLine = out.split('\n').find((l) => l.startsWith('SNKI2CERR '))
      if (okLine) {
        showAddresses(
          i2cAddressesFrom(okLine.slice('SNKI2C '.length).trim().split(/\s+/).filter(Boolean))
        )
      } else {
        setError(errLine ? errLine.slice('SNKI2CERR '.length) : 'Scan failed — check the pins/wiring.')
      }
    } catch {
      setError('Scan failed — is the board connected?')
    } finally {
      setScanning(false)
    }
  }, [connected, sel, showAddresses])

  const found = grid?.found ?? []
  // While the cursor sweeps, FOUND counts up as detected cells are crossed.
  const foundText =
    scanning && !grid
      ? '··'
      : sweep !== null
        ? String(found.filter((a) => a < sweep).length)
        : String(found.length)
  const noPins = opts.length === 0

  // --- interactive addresses (#214) ----------------------------------------
  // Clicking a found address opens an inspector: which known devices use it,
  // and any INSTALLED library part declaring that address — with an ADD button
  // that drops the part into the project (robot.yml) and pops the breadboard.
  const [inspect, setInspect] = useState<number | null>(null)

  // The last scan and the pins chosen survive undocking and docking again.
  useInstrumentHandoff(
    'i2c-detect',
    () => ({ sel, grid, inspect }),
    (s) => {
      setSel(s.sel)
      setGrid(s.grid)
      setInspect(s.inspect)
    }
  )
  const [libraries, setLibraries] = useState<PartLibraryWithParts[]>([])
  const [adding, setAdding] = useState<string | null>(null)
  const [addedId, setAddedId] = useState<string | null>(null)
  useEffect(() => {
    const load = (): void => {
      void window.api.parts
        .listLibraries()
        .then(setLibraries)
        .catch(() => setLibraries([]))
    }
    load()
    return window.api.parts.onChanged(load)
  }, [])
  // A new scan invalidates the inspector (addresses may have moved).
  useEffect(() => setInspect(null), [scanSeq])

  const addToProject = useCallback(async (libraryId: string, part: PartDefinition) => {
    setAdding(part.id)
    setAddedId(null)
    try {
      // The project folder, straight from the session (#775). This used to open
      // the pop-out board WINDOW and then poll `board.requestSource()` for the
      // payload that streams once it is open — the folder arrived as a side
      // effect of a window existing, which is why "Add" opened the deprecated
      // window at all. It is a property of the session, so it is asked for
      // directly; getting it wrong writes the part into a DIFFERENT project's
      // robot.yml (or, with no folder at all, into the userData fallback).
      const folder = (await window.api.workspace.folder().catch(() => null)) ?? undefined
      const robot = await window.api.robot.load(folder)
      // The SHARED add sequence (#716) — same ids, same robot.yml save, and the
      // part gets its Build body (footprint box / mesh) like any other add;
      // previously this path appended to robot.yml directly and scanner-added
      // parts never reached the 3-D view. No canvas position here, so the
      // libraries list (only used for position scaling) can stay empty.
      let saved: Promise<unknown> = Promise.resolve()
      addPartsToProject(
        {
          robot,
          folder,
          libraries: [],
          saveRobot: (next) => {
            saved = window.api.robot.save(folder, next)
          }
        },
        [{ libraryId, part }]
      )
      await saved
      setAddedId(part.id)
      // …then SHOW the part where it landed. The Electronics workspace is where
      // the Board View lives now; the pop-out window it used to open is
      // deprecated. Sent as an IPC so this works from a DETACHED instrument
      // window too, which cannot reach the main window's switcher directly.
      window.api.workspace.show('board')
    } catch {
      // Best-effort — a project that won't load or save shouldn't crash the panel.
    } finally {
      setAdding(null)
    }
  }, [])

  return (
    <InstrumentWindow
      name={def.name.toUpperCase()}
      helpId={`inst-${def.id}`}
      source={`I2C${sel.bus}`}
      docked={docked}
      onClose={onClose}
      onToggleDock={onToggleDock}
      {...float}
    >
      <div className="i2cdet" style={{ '--accent': def.accent, '--accent-border': def.border } as CSSProperties}>
        <PhosphorScreen className="instr__screen--accent">
          <div className="i2cdet__screen">
            {!connected ? (
              <p className="i2cdet__hint">Connect a board to scan the I²C bus.</p>
            ) : error ? (
              <p className="i2cdet__hint i2cdet__error">{error}</p>
            ) : grid ? (
              <I2cGrid key={scanSeq} grid={grid} sweep={sweep} onInspect={setInspect} />
            ) : (
              <p className="i2cdet__hint">{scanning ? 'scanning…' : 'Pick the bus + pins, then SCAN'}</p>
            )}
            {scanning && grid && <div className="i2cdet__scanning">scanning…</div>}
          </div>
        </PhosphorScreen>

        {/* Address inspector (#214): what's at the clicked address + Add offers. */}
        {inspect !== null && (
          <div className="i2cdet__inspect" role="dialog" aria-label={`Devices at ${hexAddr(inspect)}`}>
            <div className="i2cdet__inspect-head">
              <span className="i2cdet__inspect-addr">{hexAddr(inspect)}</span>
              <span className="i2cdet__inspect-title">what&rsquo;s here?</span>
              <button
                type="button"
                className="i2cdet__inspect-close"
                onClick={() => setInspect(null)}
                title="Close"
                aria-label="Close the address inspector"
              >
                ✕
              </button>
            </div>
            {partsForAddress(inspect, libraries).map(({ libraryId, part }) => (
              <div className="i2cdet__inspect-row i2cdet__inspect-row--part" key={`${libraryId}:${part.id}`}>
                <span className="i2cdet__inspect-name">{part.name}</span>
                <span className="i2cdet__inspect-lib">{libraryId}</span>
                <button
                  type="button"
                  className="i2cdet__inspect-add"
                  disabled={adding !== null}
                  onClick={() => void addToProject(libraryId, part)}
                  title="Add this part to the project and open the breadboard"
                >
                  {adding === part.id ? 'ADDING…' : addedId === part.id ? 'ADDED ✓' : 'ADD'}
                </button>
              </div>
            ))}
            {knownDevicesFor(inspect).map((name) => (
              <div className="i2cdet__inspect-row" key={name}>
                <span className="i2cdet__inspect-name">{name}</span>
              </div>
            ))}
            {partsForAddress(inspect, libraries).length === 0 && knownDevicesFor(inspect).length === 0 && (
              <div className="i2cdet__inspect-row">
                <span className="i2cdet__inspect-name">No known device for this address.</span>
              </div>
            )}
          </div>
        )}

        <div className="i2cdet__controls">
          <label className="i2cdet__pick">
            <span>BUS</span>
            <select value={sel.bus} onChange={(e) => pickBus(Number(e.target.value))} disabled={noPins}>
              {buses.map((b) => (
                <option key={b} value={b}>
                  I2C{b}
                </option>
              ))}
            </select>
          </label>
          <label className="i2cdet__pick">
            <span>SDA</span>
            <select value={sel.sda} onChange={(e) => pickSda(Number(e.target.value))} disabled={noPins}>
              {sdaOptions(opts, sel.bus).map((p) => (
                <option key={p} value={p}>
                  GP{p}
                </option>
              ))}
            </select>
          </label>
          <label className="i2cdet__pick">
            <span>SCL</span>
            <select value={sel.scl} onChange={(e) => pickScl(Number(e.target.value))} disabled={noPins}>
              {sclOptions(opts, sel.bus, sel.sda).map((p) => (
                <option key={p} value={p}>
                  GP{p}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="i2cdet__scan"
            onClick={() => void scan()}
            disabled={scanning || noPins || !connected}
            title="Run an I²C bus scan on the chosen pins"
          >
            {scanning ? 'SCANNING…' : 'SCAN'}
          </button>
        </div>

        <div className="i2cdet__readout">
          <Cell label="FOUND" value={foundText} />
          <span className="i2cdet__div" aria-hidden="true" />
          <Cell label="SDA" value={`GP${sel.sda}`} />
          <span className="i2cdet__div" aria-hidden="true" />
          <Cell label="SCL" value={`GP${sel.scl}`} />
        </div>
      </div>
    </InstrumentWindow>
  )
}

/**
 * The 8×16 i2cdetect grid: a column-header row, then 8 labelled rows of cells.
 * During the scan-sweep playback (#218) `sweep` is the cursor's flat address
 * index: the cell AT it draws as the cursor, cells past it stay unswept (dim),
 * and a detected cell pings a water-ripple as the cursor crosses it.
 * Exported for the render tests. Detected cells are clickable when `onInspect`
 * is provided (#214) — opening the address inspector.
 */
export function I2cGrid({
  grid,
  sweep,
  onInspect
}: {
  grid: I2cGridModel
  sweep: number | null
  onInspect?: (addr: number) => void
}): JSX.Element {
  return (
    <div className="i2cdet__grid" role="grid" aria-label="I²C address grid">
      <div className="i2cdet__grid-head" role="row">
        <span className="i2cdet__rowlabel i2cdet__corner" aria-hidden="true" />
        {Array.from({ length: 16 }, (_, c) => (
          <span key={c} className="i2cdet__collabel" role="columnheader">
            {c.toString(16).toUpperCase()}
          </span>
        ))}
      </div>
      {grid.rows.map((row, r) => (
        <div className="i2cdet__grid-row" role="row" key={r}>
          <span className="i2cdet__rowlabel" role="rowheader">
            {(r * 16).toString(16).toUpperCase().padStart(2, '0')}
          </span>
          {row.map((cell) => {
            const swept = sweep === null || cell.addr < sweep
            const isCursor = sweep !== null && cell.addr === sweep
            const on = cell.detected && swept
            const cls =
              `i2cdet__cell${on ? ' i2cdet__cell--on i2cdet__cell--ping' : ''}` +
              `${isCursor ? ' i2cdet__cell--cursor' : ''}${!swept && !isCursor ? ' i2cdet__cell--unswept' : ''}`
            // A revealed hit is a BUTTON (#214): click → the address inspector.
            if (on && onInspect) {
              return (
                <button
                  key={cell.addr}
                  type="button"
                  className={`${cls} i2cdet__cell--click`}
                  role="gridcell"
                  title={`Device at ${cell.label} — click for known devices`}
                  aria-label={`${cell.label} detected — inspect`}
                  onClick={() => onInspect(cell.addr)}
                >
                  {formatI2cAddr(cell.addr).slice(2)}
                </button>
              )
            }
            return (
              <span
                key={cell.addr}
                className={cls}
                role="gridcell"
                title={cell.detected ? `Device at ${cell.label}` : cell.label}
                aria-label={cell.detected ? `${cell.label} detected` : cell.label}
              >
                {on ? formatI2cAddr(cell.addr).slice(2) : '··'}
              </span>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** One labelled readout cell, mirroring the scope/meter readout strips. */
function Cell({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="i2cdet__cell-readout">
      <span className="i2cdet__cell-lbl">{label}</span>
      <span className="i2cdet__cell-val">{value}</span>
    </div>
  )
}
