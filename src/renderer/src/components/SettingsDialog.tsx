import { useStatusHistory } from '../store/status-history'
import { HISTORY_LIMIT_MAX, HISTORY_LIMIT_MIN } from '../../../shared/status-history'
import { useEffect, useState } from 'react'
import {
  useEditorSettings,
  MIN_LINE_SPACING,
  MAX_LINE_SPACING,
  type EditorPaper,
  type BreadboardBg,
  type BlockShape,
  type Density
} from '../store/settings'
import { EDITOR_THEME_LIST } from '../store/editorThemes'
import { useFocusTrap } from '../hooks/useFocusTrap'
import type { Theme } from '../hooks/useTheme'
import { AiSettingsTab } from './ChatSettings'
import { BulbIcon } from './ui-icons'
import { useLocalStorage } from '../hooks/useLocalStorage'
import { clearSuppressedPreviews, hasSuppressedPreviews } from './refactor-bus'
import { LANGUAGES, languageInfo } from '../../../shared/languages'
import { hasBlockCatalogue } from '../lib/blocks/i18n'
import {
  systemLanguage,
  urlLanguage,
  useProjectLanguage
} from '../lib/blocks/use-blocks-language'
import { classLink, ROLES, ROLE_TEXT, setRole, useRole } from '../lib/role'
import { useStatusRelay } from '../lib/status-relay'
import { updateButtonView } from './updateButton'
import { applyUpdateKeepingWork } from '../lib/unsaved-work'
import './SettingsDialog.css'

/**
 * SETTINGS DIALOG (issues #80, #81 — tabbed in #83/#84)
 * ====================================================
 *
 * A tabbed modal for the editor + chat preferences. Tabs are a simple keyed
 * list ({@link TABS}) so more can be added later.
 *
 *  - **Editor** — the cream ruled-paper preferences: paper mode (#80),
 *    line spacing (#81) and the editor colour theme (#84).
 *  - **Chat** — the multi-provider key settings, GitHub Copilot sign-in and the
 *    inline-autocomplete settings (moved out of the chat panel in #83).
 *
 * Editor values are read from / written to {@link useEditorSettings} (which
 * persists them and applies them to the document root, previewing instantly
 * behind the dialog). Chat values live in {@link ChatSettings}.
 *
 * `initialTab` lets the caller deep-link a tab — the toolbar gear opens
 * `editor`, the chat's ⚙ opens `chat`. Closes on the Close button, a click on
 * the backdrop, or Escape.
 */

/** Which settings tab is shown. Extend by adding to {@link TABS}. */
export type SettingsTab = 'appearance' | 'editor' | 'chat'

const TABS: { id: SettingsTab; label: string }[] = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'editor', label: 'Editor' },
  { id: 'chat', label: 'AI' }
]

/** Chrome density (#1381): spacing only, never which features exist. */
const DENSITY_OPTIONS: { value: Density; label: string; hint: string }[] = [
  {
    value: 'comfortable',
    label: 'Comfortable',
    hint: 'Bigger buttons, tabs and labels with more room: good for touch screens and classrooms'
  },
  { value: 'compact', label: 'Compact', hint: 'Smaller controls, more code and console on screen' }
]

/** The app-wide skins (moved here from the toolbar toggle). "Light" is the
 *  textured default skin (id `skeuomorph`); the other is the dark theme. */
const THEME_OPTIONS: { value: Theme; label: string; hint: string }[] = [
  {
    value: 'skeuomorph',
    label: 'Light',
    hint: 'The bright default skin — brushed metal, felt and cream paper'
  },
  { value: 'dark', label: 'Dark', hint: 'A dark, lights-out theme' }
]

const PAPER_OPTIONS: { value: EditorPaper; label: string; hint: string }[] = [
  { value: 'lines', label: 'Lines', hint: 'Ruled notebook lines' },
  { value: 'dots', label: 'Dots', hint: 'Subtle squared grid' },
  { value: 'off', label: 'Off', hint: 'Plain paper' }
]

export function SettingsDialog({
  onClose,
  initialTab = 'editor',
  theme,
  setTheme
}: {
  onClose: () => void
  initialTab?: SettingsTab
  theme: Theme
  setTheme: (t: Theme) => void
}): JSX.Element {
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  // Move focus into the dialog on open, trap Tab, and restore it on close.
  const dialogRef = useFocusTrap<HTMLDivElement>()

  // Re-sync the active tab if the caller re-opens with a different deep link.
  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  // Escape closes the dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="settings-backdrop" onClick={onClose} role="presentation">
      <div
        className="settings-dialog"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="settings-dialog__head">
          <h2 className="settings-dialog__title">Settings</h2>
          <AboutSnakie />
          <button
            type="button"
            className="settings-dialog__close"
            onClick={onClose}
            aria-label="Close settings"
            title="Close"
          >
            ✕
          </button>
        </header>

        <div className="settings-tabs" role="tablist" aria-label="Settings sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`settings-tab${tab === t.id ? ' is-active' : ''}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'appearance' ? (
          <AppearanceTab theme={theme} setTheme={setTheme} />
        ) : tab === 'editor' ? (
          <EditorTab />
        ) : (
          <AiSettingsTab />
        )}

        <p className="settings-dialog__foot">Changes are saved automatically.</p>
      </div>
    </div>
  )
}

/** Board View breadboard background options (#…). */
const BREADBOARD_BG_OPTIONS: { value: BreadboardBg; label: string; hint: string }[] = [
  { value: 'dark', label: 'Dark', hint: 'The default dark workbench mat' },
  { value: 'blueprint', label: 'Blueprint', hint: 'A classic blue blueprint with a light grid' },
  {
    value: 'white',
    label: 'White',
    hint: 'A plain white sheet — best for printing and screenshots'
  }
]

/**
 * BLOCK SHAPE (Settings ▸ Appearance).
 *
 * Blockly ships three renderers and they are three vocabularies rather than
 * three settings of one dial, so which suits a room is not a question the app
 * can answer on its own — a class arriving from Scratch wants the pills and the
 * hexagons; somebody reading a forty-line robot file wants the compact rows.
 * The Soft Shell palette, fonts and lettering are identical on all three, so
 * this changes the SHAPE and nothing else.
 */
const BLOCK_SHAPE_OPTIONS: { value: BlockShape; label: string; hint: string }[] = [
  {
    value: 'standard',
    label: 'Standard',
    hint: "Blockly's standard rows, flat — the most compact, and the default"
  },
  { value: 'classic', label: 'Classic', hint: "Blockly's own default, with a bevelled edge" },
  {
    value: 'scratch',
    label: 'Scratch',
    hint: 'Pill and hexagon shapes like Scratch and MakeCode — roughly twice as tall'
  }
]

/** A language's name, with a note when Snakie's own blocks aren't translated yet. */
function languageLabel(code: string): string {
  const info = languageInfo(code)
  const partial = code !== 'en' && !hasBlockCatalogue(code)
  return partial ? `${info.name} (some blocks in English)` : info.name
}

/**
 * The blocks' language (Settings ▸ Appearance): the learner's own choice, and —
 * with a project open — the project's, which is saved into its robot.yml so it
 * travels with the project. The project's wins over the learner's, and a web
 * address's `?lang=` wins over both; the hints say so when that is happening,
 * so a picker that seems to do nothing is never a mystery.
 */
function LanguageSection(): JSX.Element {
  const { language, setLanguage } = useEditorSettings()
  const project = useProjectLanguage()
  const [saveError, setSaveError] = useState<string | null>(null)
  const fromUrl = urlLanguage()
  const system = systemLanguage()
  return (
    <section className="settings-section">
      <h3 className="settings-section__title">Language</h3>
      <p className="settings-section__hint">
        The language the blocks are shown in &mdash; the words on them, the toolbox and the
        menus. The Python they make, and everything sent to and from the board, stay in English:
        that is the language of the code you are learning to write.
      </p>
      <label className="settings-field">
        <span>My language</span>
        <select
          className="settings-select"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
        >
          <option value="system">
            Match my computer{system ? ` (${languageInfo(system).name})` : ''}
          </option>
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code} lang={l.code}>
              {languageLabel(l.code)}
            </option>
          ))}
        </select>
      </label>
      {project.folder && (
        <label className="settings-field">
          <span>This project (robot.yml)</span>
          <select
            className="settings-select"
            value={project.language ?? ''}
            onChange={(e) => {
              setSaveError(null)
              project.setLanguage(e.target.value || null).catch((err: unknown) => {
                setSaveError(err instanceof Error ? err.message : String(err))
              })
            }}
          >
            <option value="">Everyone uses their own language</option>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code} lang={l.code}>
                {languageLabel(l.code)}
              </option>
            ))}
          </select>
        </label>
      )}
      {saveError && <p className="settings-section__hint">Couldn&rsquo;t save: {saveError}</p>}
      {fromUrl ? (
        <p className="settings-section__hint">
          This page was opened with <code>?lang={fromUrl}</code>, so the blocks are in{' '}
          {languageInfo(fromUrl).name} for now.
        </p>
      ) : project.language ? (
        <p className="settings-section__hint">
          This project asks for {languageInfo(project.language).name}, so its blocks are shown in
          that.
        </p>
      ) : null}
    </section>
  )
}

/** The Appearance tab: the app-wide skin + the Board View breadboard background. */

/**
 * "What brings you here" (#1393): the same optional role as the Welcome tab.
 * It only sets defaults; the class bookmark lets a school skip the question.
 */
function RoleSection(): JSX.Element {
  const { role, source } = useRole()
  const [copied, setCopied] = useState(false)
  const web = !!import.meta.env.VITE_SNAKIE_WEB
  const link = classLink(web ? `${window.location.origin}${window.location.pathname}` : undefined)
  const copy = (): void => {
    void navigator.clipboard
      ?.writeText(link)
      .then(() => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1500)
      })
      .catch(() => undefined)
  }
  const options: { value: (typeof ROLES)[number] | null; label: string }[] = [
    { value: null, label: 'Not set' },
    ...ROLES.map((r) => ({ value: r, label: ROLE_TEXT[r].name }))
  ]
  return (
    <section className="settings-section">
      <h3 className="settings-section__title">What brings you here</h3>
      <p className="settings-section__hint">
        Optional. It changes what the Welcome tab suggests, the starting density, and whether AI
        help starts on (off for students). Every part of Snakie stays open to everyone.
        {source === 'link' && role ? ` Set to ${ROLE_TEXT[role].name} by the link you opened.` : ''}
      </p>
      <div className="settings-segment" role="radiogroup" aria-label="What brings you here">
        {options.map((opt) => (
          <button
            key={opt.label}
            type="button"
            role="radio"
            aria-checked={role === opt.value}
            className={`settings-segment__btn${role === opt.value ? ' is-active' : ''}`}
            onClick={() => setRole(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <p className="settings-section__hint settings-role__link">
        For a class: bookmark <code>{link}</code> on pupils&apos; computers. Snakie opens set up
        for students every time, even in a guest profile, with AI hidden. Add{' '}
        <code>&amp;ai=off</code> to keep AI off even if someone changes their role.{' '}
        <button type="button" className="settings-role__copy" onClick={copy}>
          {copied ? 'Copied' : 'Copy link'}
        </button>
      </p>
    </section>
  )
}

function AppearanceTab({
  theme,
  setTheme
}: {
  theme: Theme
  setTheme: (t: Theme) => void
}): JSX.Element {
  const {
    breadboardBg,
    setBreadboardBg,
    showTips,
    setShowTips,
    blockShape,
    setBlockShape,
    blockLevel,
    setBlockLevel,
    density,
    setDensity
  } = useEditorSettings()
  return (
    <>
      <section className="settings-section">
        <h3 className="settings-section__title">Theme</h3>
        <p className="settings-section__hint">
          The overall Snakie skin — a bright Light theme or a dark theme.
        </p>
        <div className="settings-segment" role="radiogroup" aria-label="Theme">
          {THEME_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={theme === opt.value}
              className={`settings-segment__btn${theme === opt.value ? ' is-active' : ''}`}
              onClick={() => setTheme(opt.value)}
              title={opt.hint}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      <RoleSection />

      <section className="settings-section">
        <h3 className="settings-section__title">Density</h3>
        <p className="settings-section__hint">
          Comfortable gives bigger buttons and tabs for touch screens. Compact fits more on
          screen. Everything works the same in both.
        </p>
        <div className="settings-segment" role="radiogroup" aria-label="Density">
          {DENSITY_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={density === opt.value}
              className={`settings-segment__btn${density === opt.value ? ' is-active' : ''}`}
              onClick={() => setDensity(opt.value)}
              title={opt.hint}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      <section className="settings-section">
        <h3 className="settings-section__title">Breadboard background</h3>
        <p className="settings-section__hint">The backdrop behind the Board View wiring canvas.</p>
        <div className="settings-segment" role="radiogroup" aria-label="Breadboard background">
          {BREADBOARD_BG_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={breadboardBg === opt.value}
              className={`settings-segment__btn${breadboardBg === opt.value ? ' is-active' : ''}`}
              onClick={() => setBreadboardBg(opt.value)}
              title={opt.hint}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      <section className="settings-section">
        <h3 className="settings-section__title">Block shape</h3>
        <p className="settings-section__hint">
          The shape the Blocks canvas draws in. The colours, fonts and lettering are the same on
          all three — only the geometry changes, and an open canvas redraws as soon as you pick.
        </p>
        <div className="settings-segment" role="radiogroup" aria-label="Block shape">
          {BLOCK_SHAPE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={blockShape === opt.value}
              className={`settings-segment__btn${blockShape === opt.value ? ' is-active' : ''}`}
              onClick={() => setBlockShape(opt.value)}
              title={opt.hint}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      <LanguageSection />

      <section className="settings-section">
        <h3 className="settings-section__title">Advanced blocks</h3>
        <p className="settings-section__hint">
          The Blocks toolbox starts with the beginner&rsquo;s drawers. Switch this on to add
          classes, <code>try</code>, comprehensions, slices, bitwise maths, files and the grey
          Python blocks. A program that already uses them opens and runs either way &mdash; this
          only changes what the toolbox offers.
        </p>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={blockLevel === 'advanced'}
            onChange={(e) => setBlockLevel(e.target.checked ? 'advanced' : 'simple')}
          />
          Show advanced blocks
        </label>
      </section>

      <section className="settings-section">
        <h3 className="settings-section__title">Status bar tips</h3>
        <p className="settings-section__hint">
          Rotate a <BulbIcon size={12} /> discovery tip through the status bar when it has nothing
          else to say.
        </p>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={showTips}
            onChange={(e) => setShowTips(e.target.checked)}
          />
          <span>Show tips in the status bar</span>
        </label>
      </section>
    </>
  )
}

/** The Editor tab: notebook paper, line spacing and the editor colour theme. */
function EditorTab(): JSX.Element {
  const {
    paper,
    lineSpacing,
    editorTheme,
    checkFirmwareUpdates,
    minimap,
    setPaper,
    setLineSpacing,
    setEditorTheme,
    setCheckFirmwareUpdates,
    setMinimap
  } = useEditorSettings()
  // Refactoring hints (#634 §9). Read here through the same localStorage keys
  // the editor reads, rather than the settings store, because the engine is
  // shared with the web build and has no Electron settings behind it.
  const [styleHints, setStyleHints] = useLocalStorage<boolean>('snakie.refactor.styleHints', false)
  const [skipPreviews, setSkipPreviews] = useState(() => hasSuppressedPreviews())

  return (
    <>
      <section className="settings-section">
        <h3 className="settings-section__title">Notebook paper</h3>
        <p className="settings-section__hint">
          Ruled lines for the cream paper editor — or a subtle squared grid of dots, or nothing.
        </p>
        <div className="settings-segment" role="radiogroup" aria-label="Notebook paper">
          {PAPER_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={paper === opt.value}
              className={`settings-segment__btn${paper === opt.value ? ' is-active' : ''}`}
              onClick={() => setPaper(opt.value)}
              title={opt.hint}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section__row">
          <h3 className="settings-section__title">Line spacing</h3>
          <span className="settings-value">{lineSpacing} px</span>
        </div>
        <p className="settings-section__hint">
          The editor line height — and the gap between ruled lines when paper is on.
        </p>
        <input
          type="range"
          className="settings-range"
          min={MIN_LINE_SPACING}
          max={MAX_LINE_SPACING}
          step={1}
          value={lineSpacing}
          onChange={(e) => setLineSpacing(Number(e.target.value))}
          aria-label="Line spacing in pixels"
        />
        <div className="settings-range__scale" aria-hidden="true">
          <span>{MIN_LINE_SPACING}</span>
          <span>{MAX_LINE_SPACING}</span>
        </div>
      </section>

      <section className="settings-section">
        <h3 className="settings-section__title">Editor theme</h3>
        <p className="settings-section__hint">
          Syntax colours + paper for the editor. Paper themes keep the ruled lines; a dark theme
          hides them.
        </p>
        <div className="settings-segment" role="radiogroup" aria-label="Editor theme">
          {EDITOR_THEME_LIST.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={editorTheme === t.id}
              className={`settings-segment__btn${editorTheme === t.id ? ' is-active' : ''}`}
              onClick={() => setEditorTheme(t.id)}
              title={t.hint}
            >
              {t.label}
            </button>
          ))}
        </div>
      </section>

      <section className="settings-section">
        <h3 className="settings-section__title">Mini-map</h3>
        <p className="settings-section__hint">
          Show the code overview mini-map down the right edge of the editor.
        </p>
        <label className="settings-check">
          <input type="checkbox" checked={minimap} onChange={(e) => setMinimap(e.target.checked)} />
          <span>Show the editor mini-map</span>
        </label>
      </section>

      <section className="settings-section">
        <h3 className="settings-section__title">Refactoring hints</h3>
        <p className="settings-section__hint">
          Snakie always points out the MicroPython ones — a tick counter that will wrap, an
          interrupt handler that allocates — because those are bugs waiting to happen. Turn this on
          to also see the style suggestions: guard clauses, simpler loops, names for magic numbers.
          Right-click → Refactor… offers everything either way.
        </p>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={styleHints}
            onChange={(e) => setStyleHints(e.target.checked)}
          />
          <span>Show style suggestions in Problems</span>
        </label>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={!skipPreviews}
            onChange={(e) => {
              if (e.target.checked) clearSuppressedPreviews()
              setSkipPreviews(!e.target.checked)
            }}
          />
          <span>Always preview a refactoring before applying it</span>
        </label>
      </section>

      <section className="settings-section">
        <h3 className="settings-section__title">Firmware updates</h3>
        <p className="settings-section__hint">
          Check whether a newer MicroPython is available for the connected device and prompt you
          from the Flash-firmware button.
        </p>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={checkFirmwareUpdates}
            onChange={(e) => setCheckFirmwareUpdates(e.target.checked)}
          />
          <span>Check for newer MicroPython firmware</span>
        </label>
      </section>

      <StatusHistorySettings />
    </>
  )
}

/**
 * What the status bar keeps (#953).
 *
 * The bar shows one line and each message wipes the last, so the history is
 * where a message goes to still exist. Three controls, because those are the
 * three questions: keep any at all, how many, and get rid of what is there.
 */
function StatusHistorySettings(): JSX.Element {
  const { entries, limit, enabled, clear, setLimit, setEnabled } = useStatusHistory()
  return (
    <section className="settings-section">
      <div className="settings-section__row">
        <h3 className="settings-section__title">Status history</h3>
        <span className="settings-value">
          {entries.length} {entries.length === 1 ? 'message' : 'messages'}
        </span>
      </div>
      <p className="settings-section__hint">
        The status bar shows one message at a time. Click it to see the ones before it.
      </p>
      <label className="settings-check">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <span>Keep a history of status messages</span>
      </label>
      <div className="settings-section__row">
        <label className="settings-shist__label" htmlFor="status-history-limit">
          Keep the most recent
        </label>
        <input
          id="status-history-limit"
          // UNCONTROLLED, committed on blur or Enter. A controlled field would
          // apply every keystroke, and typing "500" over "200" passes through
          // "5" — which trims the log to its floor one character into an edit.
          // `key` re-seeds the field if the limit changes from elsewhere.
          key={limit}
          type="number"
          className="settings-shist__number"
          min={HISTORY_LIMIT_MIN}
          max={HISTORY_LIMIT_MAX}
          step={10}
          defaultValue={limit}
          disabled={!enabled}
          onBlur={(e) => setLimit(Number(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          }}
        />
      </div>
      <p className="settings-section__hint">
        Older messages are dropped past this. Turning the history off clears what is stored.
      </p>
      <button
        type="button"
        className="settings-shist__clear"
        onClick={clear}
        disabled={entries.length === 0}
      >
        Clear history now
      </button>
    </section>
  )
}

/**
 * The app version and updates (Kev, 2026-12-05). On small screens there is no
 * status bar, so this is where you see which Snakie you have, check for a new
 * one, and install one that is ready (the gear carries a dot until then).
 */
function AboutSnakie(): JSX.Element | null {
  const { version, update } = useStatusRelay()
  const view = updateButtonView(update, version)
  if (!view.label) return null
  const act = (): void => {
    if (view.action === 'download') void window.api.updates.download()
    else if (view.action === 'quitAndInstall')
      void applyUpdateKeepingWork(() => window.api.updates.quitAndInstall())
    else void window.api.updates.check()
  }
  return (
    <span className="settings-about">
      {view.isUpdate ? (
        view.clickable ? (
          <button type="button" className="btn btn--primary btn--sm" title={view.title} onClick={act}>
            {view.label}
          </button>
        ) : (
          <span title={view.title}>{view.label}</span>
        )
      ) : (
        <>
          Snakie {view.label}
          <button type="button" className="settings-about__check" onClick={act}>
            Check for updates
          </button>
        </>
      )}
    </span>
  )
}
