import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDeviceStatus } from '../hooks/useDeviceStatus'
import { refreshDiscoveredModules, useDiscoveredModules } from '../hooks/useDiscoveredModules'
import { isVirtualPort } from '../../../shared/virtual-device'
import {
  boardName,
  buildDate,
  buildKind,
  chipName,
  decodeMpy,
  featureRows,
  firmwareDifferences,
  firmwareMembersSnippet,
  firmwareModules,
  firmwareReportSnippet,
  firmwareReportText,
  firmwareVerdict,
  formatBytes,
  parseFirmwareReport,
  reportPort,
  standardBuildFor,
  type FirmwareDifference,
  type FirmwareReport
} from '../../../shared/firmware-report'
import type { FlashBoardHint } from '../../../shared/firmware-download'
import { addImportEdit } from '../../../shared/add-import'
import { applyImportEdit } from '../lib/apply-import'
import { parseModuleMembers } from '../../../shared/module-discovery'
import { loadMicropythonStubs, stubModule, type StubCatalogue, type StubMember } from './micropython-stubs'
import { getActiveEditor, dispatchMenuCommand } from './editorBridge'
import { requestBoard } from './board-dialog-bus'
import { useActiveBoardName } from '../store/active-board'
import { AboutBoard } from './AboutBoard'
import { dispatchOpenTool } from './tools-bus'
import './AboutFirmware.css'

/**
 * ABOUT THIS FIRMWARE (epic #1591; Kev picked option A for every decision on
 * the mockups, 2026-12-09)
 * =============================================================================
 *
 * A dialog with four tabs, opened from the status bar's Firmware menu, the
 * board menu on small screens, Tools ▸ About This Firmware and the palette:
 *
 * - **Overview**: a one-line verdict, the build, memory and storage, and what
 *   the firmware can do in plain words.
 * - **Board**: the hardware itself: photo, maker, chip, memory, what is on it
 *   and its pins. Device files' "i" button opens here.
 * - **Modules**: every module the board can import, and inside each one its
 *   classes, functions and constants, with "+ Add import".
 * - **Differences**: what differs from a standard MicroPython build for this
 *   board, each with a next step.
 *
 * Never a dead end: with no board it explains what it shows and offers Connect
 * a board, Use the virtual board and Flash new firmware.
 *
 * It only reads the board. The report probe is cached per connection; the
 * module list is the shared discovery probe the Libraries side already uses.
 */

export type AboutTab = 'overview' | 'board' | 'modules' | 'differences'

interface Props {
  onClose: () => void
  /** Open the flasher, on the board this dialog identified when it could. */
  onFlash: (hint?: FlashBoardHint) => void
  /** The newest stable release for this board, from the update check. */
  latest?: string
  /** Open on this tab. */
  initialTab?: AboutTab
}

let cache: { key: string; report: FirmwareReport } | null = null

/** Drop the cached report: the board it came from has gone. */
export function forgetFirmwareReport(): void {
  cache = null
}

const CHIP_ICON = (
  <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <rect x="6" y="6" width="12" height="12" rx="2" />
    <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
  </svg>
)
const BOLT = (
  <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M13 2 4 14h7l-1 8 9-12h-7z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
  </svg>
)

const TAG: Record<FirmwareDifference['kind'], { label: string; cls: string }> = {
  extra: { label: 'Extra', cls: 'x' },
  missing: { label: 'Missing', cls: 'm' },
  off: { label: 'Off', cls: 'm' },
  older: { label: 'Older', cls: 'm' },
  preview: { label: 'Preview', cls: 'x' },
  custom: { label: 'Custom', cls: 'x' }
}

/** First sentence of a stub docstring, for a one-line description. */
function firstLine(doc?: string): string {
  if (!doc) return ''
  const t = doc.replace(/`/g, '').split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim()
  const m = /^(.+?[.!?])(\s|$)/.exec(t)
  return (m ? m[1] : t).slice(0, 110)
}

export function AboutFirmware({ onClose, onFlash, latest, initialTab = 'overview' }: Props): JSX.Element {
  const status = useDeviceStatus()
  const connected = status.state === 'connected'
  const virtual = connected && isVirtualPort(status.path)
  const activeBoard = useActiveBoardName()
  const discovery = useDiscoveredModules(connected)
  const [tab, setTab] = useState<AboutTab>(initialTab)
  const [report, setReport] = useState<FirmwareReport | null>(null)
  const [state, setState] = useState<'idle' | 'reading' | 'failed'>('idle')
  const [toast, setToast] = useState<string | null>(null)
  const [moduleSel, setModuleSel] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  const key = `${status.path ?? ''}|${status.state}`
  const read = useCallback(
    async (force = false) => {
      if (!connected) return
      if (!force && cache?.key === key) {
        setReport(cache.report)
        return
      }
      setState('reading')
      try {
        const out = await window.api.device.eval(firmwareReportSnippet())
        const r = parseFirmwareReport(out)
        if (!r) throw new Error('no report')
        cache = { key, report: r }
        setReport(r)
        setState('idle')
      } catch {
        setState('failed')
      }
    },
    [connected, key]
  )

  useEffect(() => {
    setReport(null)
    if (connected) void read()
    else cache = null
  }, [connected, read])

  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', esc)
    ref.current?.focus()
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 3200)
    return () => clearTimeout(t)
  }, [toast])

  const found = discovery.found
  const diffs = useMemo(
    () => (report && !virtual ? firmwareDifferences(report, found, latest) : []),
    [report, found, latest, virtual]
  )

  const copyReport = async (): Promise<void> => {
    if (!report) return
    try {
      await navigator.clipboard.writeText(firmwareReportText(report, found, diffs, { virtual }))
      setToast('Report copied. Paste it into a forum post or bug report.')
    } catch {
      setToast("Couldn't copy. Your browser blocked the clipboard.")
    }
  }

  const flash = (): void => {
    onClose()
    // The board's own name and build, so the flasher opens on it rather than
    // on "Other / set up manually" (a virtual board has nothing to flash).
    onFlash(report && !virtual ? { machine: report.machine ?? report.implMachine, build: report.build } : undefined)
  }

  const connectReal = async (): Promise<void> => {
    onClose()
    if (virtual) {
      try {
        await window.api.device.disconnect()
      } catch {
        /* already gone */
      }
    }
    await requestBoard('notfound')
  }

  const seeModules = (names?: string[]): void => {
    setModuleSel(names?.[0] ?? null)
    setTab('modules')
  }

  let body: JSX.Element
  if (!connected) {
    body = (
      <div className="fwabout__empty">
        <div className="fwabout__empty-icon" aria-hidden="true">
          {CHIP_ICON}
        </div>
        <h3>Connect a board to see what it is</h3>
        <p>Snakie reads the board and shows you, without changing anything:</p>
        <ul>
          <li>which board it is: its chip, memory and features</li>
          <li>which MicroPython it runs, and whether there is a newer one</li>
          <li>what it can do: fast code, PIO, Wi-Fi, Bluetooth</li>
          <li>every module and function you can use</li>
          <li>anything different from a standard build</li>
        </ul>
        <div className="fwabout__row">
          <button type="button" className="fwabout__btn fwabout__btn--go" onClick={() => void connectReal()}>
            Connect a board
          </button>
          <button
            type="button"
            className="fwabout__btn"
            onClick={() => {
              dispatchMenuCommand('device.useVirtual')
            }}
          >
            Use the virtual board
          </button>
        </div>
      </div>
    )
  } else if (!report) {
    body = (
      <div className="fwabout__empty">
        {state === 'failed' ? (
          <>
            <h3>The board didn&apos;t answer</h3>
            <p>It may be busy running a program. Stop it, then try again.</p>
            <div className="fwabout__row">
              <button
                type="button"
                className="fwabout__btn fwabout__btn--go"
                onClick={() => {
                  void (async () => {
                    try {
                      await window.api.device.interrupt()
                    } catch {
                      /* nothing running */
                    }
                    await read(true)
                  })()
                }}
              >
                Stop and try again
              </button>
            </div>
          </>
        ) : (
          <p className="fwabout__reading">Reading the board…</p>
        )}
      </div>
    )
  } else if (tab === 'overview') {
    body = (
      <Overview
        report={report}
        diffs={diffs}
        virtual={virtual}
        actsLike={activeBoard}
        latest={latest}
        onFlash={flash}
        onDiffs={() => setTab('differences')}
      />
    )
  } else if (tab === 'board') {
    body = (
      <AboutBoard
        report={report}
        virtual={virtual}
        actsLike={activeBoard}
        onFindBoard={() => {
          onClose()
          dispatchOpenTool('boardFinder')
        }}
      />
    )
  } else if (tab === 'modules') {
    body = (
      <Modules
        report={report}
        found={found}
        scanning={discovery.scanning}
        diffs={diffs}
        selected={moduleSel}
        onSelect={setModuleSel}
        onRescan={() => refreshDiscoveredModules(connected)}
        onAdded={(t) => setToast(t)}
      />
    )
  } else {
    body = <Differences report={report} diffs={diffs} virtual={virtual} onFlash={flash} onModules={seeModules} />
  }

  const showTabs = connected && !!report
  return createPortal(
    <div className="fwabout__overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="fwabout" role="dialog" aria-modal="true" aria-labelledby="fwabout-title" tabIndex={-1}>
        <div className="fwabout__hd">
          <h2 id="fwabout-title">About this board and firmware</h2>
          <button type="button" className="fwabout__x" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        {showTabs && (
          <div className="fwabout__tabs" role="tablist">
            {(
              [
                ['overview', 'Overview'],
                ['board', 'Board'],
                ['modules', 'Modules'],
                ['differences', 'Differences']
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                className={`fwabout__tab${tab === k ? ' is-on' : ''}`}
                onClick={() => setTab(k)}
              >
                {label}
                {k === 'differences' && <span className="fwabout__count">{diffs.length}</span>}
              </button>
            ))}
          </div>
        )}
        <div className="fwabout__bd">{body}</div>
        <div className="fwabout__ft">
          <span className="fwabout__ft-note">
            {!connected
              ? 'No board yet? You can still flash one.'
              : virtual
                ? 'The virtual board runs in this tab.'
                : 'Read from the board just now. Nothing on it was changed.'}
          </span>
          {connected && report && (
            <button type="button" className="fwabout__btn" onClick={() => void copyReport()}>
              Copy report
            </button>
          )}
          {virtual ? (
            <button type="button" className="fwabout__btn fwabout__btn--go" onClick={() => void connectReal()}>
              Connect a real board
            </button>
          ) : (
            <button type="button" className="fwabout__btn" onClick={flash}>
              {BOLT} Flash new firmware
            </button>
          )}
        </div>
        {toast && (
          <div className="fwabout__toast" role="status">
            {toast}
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}

function Overview({
  report,
  diffs,
  virtual,
  actsLike,
  latest,
  onFlash,
  onDiffs
}: {
  report: FirmwareReport
  diffs: FirmwareDifference[]
  virtual: boolean
  actsLike: string | null
  latest?: string
  onFlash: () => void
  onDiffs: () => void
}): JSX.Element {
  const verdict = firmwareVerdict(report, diffs, { virtual })
  const std = standardBuildFor(report)
  const mpy = decodeMpy(report.mpy)
  const kind = buildKind(report)
  const date = buildDate(report)
  const older = diffs.find((d) => d.kind === 'older')
  const sub = virtual
    ? 'Real MicroPython, built for WebAssembly. Snakie adds machine and neopixel so pins and LEDs work on the picture.'
    : !std
      ? `Snakie has no standard build to compare a ${reportPort(report) || 'this'} board with yet.`
      : diffs.length === 0
        ? `Matches ${std.label}. Nothing extra, nothing missing.`
        : older
          ? `${older.detail}`
          : null
  const rows: [string, React.ReactNode][] = [
    ['Port', reportPort(report) || '—'],
    ['Build', report.build ? <code>{report.build}</code> : '—'],
    [
      'Version',
      `v${(report.release || report.implVersion || '').replace(/^v/, '')}${virtual ? '' : `, ${kind === 'release' ? 'release' : kind === 'preview' ? 'preview build' : 'custom build'}`}`
    ],
    ...(date ? ([['Built', date]] as [string, string][]) : []),
    virtual ? ['Acts like', actsLike ?? 'The board you picked'] : ['Chip', chipName(report) ?? report.machine ?? '—'],
    ['.mpy files', mpy ? `${mpy.version}, ${mpy.arch}` : '—']
  ]
  const used = (report.memAlloc ?? 0) + (report.memFree ?? 0)
  const meter = (label: string, free?: number, total?: number): JSX.Element => (
    <div className="fwabout__meter">
      <div className="fwabout__meter-t">
        <span>{label}</span>
        <b>
          {formatBytes(free)}
          {total ? ` of ${formatBytes(total)}` : ''}
        </b>
      </div>
      <div className="fwabout__bar">
        <i style={{ width: total && free !== undefined ? `${Math.max(2, Math.round(((total - free) / total) * 100))}%` : '0%' }} />
      </div>
    </div>
  )
  return (
    <div className="fwabout__ov">
      <div className="fwabout__sum">
        <div className="fwabout__chip">{CHIP_ICON}</div>
        <div className="fwabout__sum-main">
          <h3>{virtual ? 'Virtual board' : (boardName(report) ?? 'Your board')}</h3>
          <div className={`fwabout__verdict fwabout__verdict--${verdict.tone}`}>
            <i aria-hidden="true" />
            {verdict.text}
          </div>
          {sub && <div className="fwabout__sub">{sub}</div>}
          {!older && diffs.length > 0 && (
            <button type="button" className="fwabout__link" onClick={onDiffs}>
              See {diffs.length === 1 ? 'the difference' : `the ${diffs.length} differences`}
            </button>
          )}
        </div>
        {older && latest && (
          <button type="button" className="fwabout__btn fwabout__btn--go fwabout__sum-act" onClick={onFlash}>
            {BOLT} Flash {latest}
          </button>
        )}
      </div>
      <div className="fwabout__grid">
        <div className="fwabout__col">
          <div className="fwabout__card">
            <h4>Build</h4>
            <dl className="fwabout__kv">
              {rows.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="fwabout__card">
            <h4>Memory and storage</h4>
            {meter('Free memory', report.memFree, used || undefined)}
            {virtual ? (
              <div className="fwabout__meter-t">
                <span>Storage</span>
                <b>Your project files</b>
              </div>
            ) : (
              meter('Free storage', report.fsFree, report.fsTotal)
            )}
          </div>
        </div>
        <div className="fwabout__card">
          <h4>What this firmware can do</h4>
          <div className="fwabout__feat">
            {featureRows(report, { virtual }).map((f) => (
              <div key={f.name}>
                <span className={f.on ? 'y' : 'n'} aria-label={f.on ? 'Yes' : 'No'}>
                  {f.on ? '✓' : '–'}
                </span>
                <span>
                  <b>{f.name}</b> <span className="s">{f.note}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

interface MemberRow {
  name: string
  kind: 'class' | 'function' | 'constant' | 'other'
  doc: string
  extra: boolean
}

function Modules({
  report,
  found,
  scanning,
  diffs,
  selected,
  onSelect,
  onRescan,
  onAdded
}: {
  report: FirmwareReport
  found: ReturnType<typeof useDiscoveredModules>['found']
  scanning: boolean
  diffs: FirmwareDifference[]
  selected: string | null
  onSelect: (m: string | null) => void
  onRescan: () => void
  onAdded: (text: string) => void
}): JSX.Element {
  const [stubs, setStubs] = useState<StubCatalogue | null>(null)
  const [query, setQuery] = useState('')
  const [members, setMembers] = useState<Record<string, string[] | 'loading'>>({})
  useEffect(() => {
    void loadMicropythonStubs().then(setStubs)
  }, [])

  const extras = new Set(diffs.find((d) => d.kind === 'extra')?.modules ?? [])
  const fw = firmwareModules(found)
  const files = found.filesystem
  const q = query.trim().toLowerCase()
  const matches = (m: string): boolean => {
    if (!q) return true
    if (m.toLowerCase().includes(q)) return true
    const s = stubs ? stubModule(stubs, m) : undefined
    if (s && Object.keys(s.members).some((n) => n.toLowerCase().includes(q))) return true
    const got = members[m]
    return Array.isArray(got) && got.some((n) => n.toLowerCase().includes(q))
  }
  const fwShown = fw.filter(matches)
  const filesShown = files.filter(matches)
  const current = selected && [...fw, ...files].includes(selected) ? selected : (fwShown[0] ?? filesShown[0] ?? null)

  useEffect(() => {
    if (!current || members[current]) return
    setMembers((m) => ({ ...m, [current]: 'loading' }))
    void window.api.device
      .eval(firmwareMembersSnippet(current))
      .then((out) => parseModuleMembers(out))
      .catch(() => [] as string[])
      .then((names) => setMembers((m) => ({ ...m, [current]: names })))
  }, [current, members])

  const port = reportPort(report)
  const stub = current && stubs ? stubModule(stubs, current) : undefined
  const got = current ? members[current] : undefined
  const rows: MemberRow[] = Array.isArray(got)
    ? got
        .filter((n) => !n.startsWith('_'))
        .filter((n) => !q || current?.toLowerCase().includes(q) || n.toLowerCase().includes(q))
        .map((n) => {
          const sm: StubMember | undefined = stub?.members[n]
          const kind: MemberRow['kind'] =
            sm?.kind === 'class'
              ? 'class'
              : sm?.kind === 'function' || sm?.kind === 'method'
                ? 'function'
                : sm?.kind === 'constant' || sm?.kind === 'variable'
                  ? 'constant'
                  : 'other'
          return { name: n, kind, doc: firstLine(sm?.doc), extra: !!stub && !sm }
        })
    : []
  const groups: [string, MemberRow[]][] = (
    [
      ['Classes', rows.filter((r) => r.kind === 'class')],
      ['Functions', rows.filter((r) => r.kind === 'function')],
      ['Constants', rows.filter((r) => r.kind === 'constant')],
      [stub ? 'Not in the standard docs' : 'Names', rows.filter((r) => r.kind === 'other')]
    ] as [string, MemberRow[]][]
  ).filter(([, r]) => r.length > 0)

  const add = (member: string, kind: MemberRow['kind']): void => {
    const ed = getActiveEditor()
    const model = ed?.getModel()
    if (!ed || !model || !current) {
      onAdded('Open a Python file first, then add the import.')
      return
    }
    const edit = addImportEdit(model.getValue(), current, kind === 'constant' || kind === 'other' || kind === 'class' || kind === 'function' ? member : undefined)
    if (!edit) {
      onAdded(`${current}.${member} is already imported.`)
      return
    }
    applyImportEdit(ed, model, edit, 'about-firmware')
    onAdded(`Added "${edit.text}" to your file.`)
  }

  const portNote = port && stub?.ports && !stub.ports.includes(port) ? ` (docs are for ${stub.ports.join(', ')})` : ''
  return (
    <div className="fwabout__mods">
      <input
        className="fwabout__search"
        type="search"
        placeholder={`Search ${fw.length + files.length} modules and their functions`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Search modules and functions"
      />
      <div className="fwabout__mods-grid">
        <div className="fwabout__list" role="listbox" aria-label="Modules">
          {!found.complete && (
            <div className="fwabout__list-note">
              {scanning ? 'Listing modules…' : "The board didn't list its modules."}{' '}
              {!scanning && (
                <button type="button" className="fwabout__link" onClick={onRescan}>
                  Try again
                </button>
              )}
            </div>
          )}
          {fwShown.length > 0 && <div className="fwabout__g">In the firmware · {fwShown.length}</div>}
          {fwShown.map((m) => (
            <button
              key={m}
              type="button"
              role="option"
              aria-selected={m === current}
              className={`fwabout__r${m === current ? ' is-on' : ''}`}
              onClick={() => onSelect(m)}
            >
              {m}
              {extras.has(m) && <span className="fwabout__tag x">Extra</span>}
            </button>
          ))}
          {filesShown.length > 0 && <div className="fwabout__g">Files on the board · {filesShown.length}</div>}
          {filesShown.map((m) => (
            <button
              key={m}
              type="button"
              role="option"
              aria-selected={m === current}
              className={`fwabout__r${m === current ? ' is-on' : ''}`}
              onClick={() => onSelect(m)}
            >
              {m}
            </button>
          ))}
          {found.complete && fwShown.length + filesShown.length === 0 && (
            <div className="fwabout__list-note">Nothing matches “{query}”.</div>
          )}
        </div>
        <div className="fwabout__mem">
          {current ? (
            <>
              <h3>
                {current}
                <span className={`fwabout__tag ${extras.has(current) ? 'x' : 'o'}`}>
                  {files.includes(current) ? 'file' : extras.has(current) ? 'extra' : 'built in'}
                </span>
              </h3>
              <p>
                {firstLine(stub?.doc) || (extras.has(current) ? 'Added by whoever made this firmware.' : '')}
                {stub?.url && (
                  <>
                    {' '}
                    <a className="fwabout__link" href={stub.url} target="_blank" rel="noreferrer">
                      MicroPython docs{portNote}
                    </a>
                  </>
                )}
              </p>
              {got === 'loading' && <p className="fwabout__reading">Looking inside…</p>}
              {Array.isArray(got) && rows.length === 0 && (
                <p className="fwabout__reading">{q ? 'No names here match.' : 'This module has no public names.'}</p>
              )}
              {groups.map(([label, list]) => (
                <div key={label}>
                  <div className="fwabout__sec">{label}</div>
                  {list.map((r) => (
                    <div key={r.name} className="fwabout__m">
                      <code>
                        {r.name}
                        {r.kind === 'function' ? '()' : ''}
                      </code>
                      <span className="d">{r.doc}</span>
                      {r.extra && <span className="fwabout__tag x">Extra</span>}
                      <button type="button" className="fwabout__add" onClick={() => add(r.name, r.kind)}>
                        + Add import
                      </button>
                    </div>
                  ))}
                </div>
              ))}
            </>
          ) : (
            <p className="fwabout__reading">{scanning ? 'Listing modules…' : 'Pick a module to see inside it.'}</p>
          )}
        </div>
      </div>
    </div>
  )
}

function Differences({
  report,
  diffs,
  virtual,
  onFlash,
  onModules
}: {
  report: FirmwareReport
  diffs: FirmwareDifference[]
  virtual: boolean
  onFlash: () => void
  onModules: (names?: string[]) => void
}): JSX.Element {
  const std = standardBuildFor(report)
  if (virtual || !std) {
    return (
      <div className="fwabout__empty">
        <h3>Nothing to compare with yet</h3>
        <p>
          {virtual
            ? 'The virtual board is MicroPython built for your browser, so there is no standard board build to compare it with.'
            : `Snakie can compare rp2 (Pico) and ESP32 boards with a standard build so far. This board runs the ${reportPort(report) || 'unknown'} port.`}
        </p>
      </div>
    )
  }
  return (
    <div className="fwabout__diffs">
      <p className="fwabout__cmp">Compared with {std.label}.</p>
      {diffs.length === 0 && (
        <div className="fwabout__d">
          <span className="fwabout__tag o">Same</span>
          <div>
            <b>No differences</b>
            <p>Same modules and features as a standard build. Tutorials for this board should work as written.</p>
          </div>
        </div>
      )}
      {diffs.map((d) => (
        <div key={d.kind + d.title} className="fwabout__d">
          <span className={`fwabout__tag ${TAG[d.kind].cls}`}>{TAG[d.kind].label}</span>
          <div>
            <b>
              {d.title}
              {d.modules?.length ? (
                <>
                  : <code>{d.modules.join(', ')}</code>
                </>
              ) : null}
            </b>
            <p>{d.detail}</p>
          </div>
          {d.kind === 'extra' ? (
            <button type="button" className="fwabout__btn fwabout__nx" onClick={() => onModules(d.modules)}>
              See modules
            </button>
          ) : (
            <button type="button" className="fwabout__btn fwabout__nx" onClick={onFlash}>
              {BOLT} Flash new firmware
            </button>
          )}
        </div>
      ))}
      <p className="fwabout__cmp">
        The standard list is a short one for now; extras are found by name. Missing something? Copy the report into a
        bug report.
      </p>
    </div>
  )
}
