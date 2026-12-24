/**
 * THE PALETTE COMMANDS THAT HAVE NO MENU ITEM (#1460).
 * =============================================================================
 *
 * The menu covers files, the device, workspaces, density and tools. The issue
 * asks for more: every side panel, the skin, every instrument and every help
 * article. Each list here is generated from the table that already defines
 * those things (the activity bar's views, the instrument registry, the help
 * tree), so a new panel, instrument or article is in the palette on its own.
 *
 * Pure: the shell hands in what each command does, so this is testable in
 * node and holds no React.
 */
import type { PaletteCommand } from './command-palette'
import { requestLibraryCatalog } from '../components/libraries/library-markers'
import { requestOpenFromGithub } from './github-project'
import { requestPublishToGithub } from './github-publish'
import { IS_WEB } from './env'
import type { HelpNode } from '../components/help-content'
import type { InstrumentDef } from '../components/instruments-registry'

/** A side panel the palette can open. Mirrors the activity bar's views. */
export interface PalettePanel {
  id: string
  label: string
  /** Needs the desktop app (plugins): explained on the web, not hidden. */
  desktopOnly?: boolean
  keywords?: string[]
}

/** The activity bar's views, in its order. `ActivityBar.tsx` keeps the icons;
 *  a test checks this list against its `ActivityView` union. */
export const PALETTE_PANELS: readonly PalettePanel[] = [
  { id: 'files', label: 'Files', keywords: ['folder', 'tree', 'explorer', 'board files'] },
  { id: 'source-control', label: 'Source control', keywords: ['git', 'github', 'commit', 'send changes', 'get latest'] },
  {
    id: 'packages',
    label: 'Libraries',
    keywords: ['packages', 'modules', 'drivers', 'mip', 'install', 'get libraries']
  },
  { id: 'plugins', label: 'Plugins', desktopOnly: true, keywords: ['extensions'] },
  { id: 'inspect', label: 'Inspect', keywords: ['variables', 'outline', 'memory'] },
  { id: 'report-bug', label: 'Report a bug', keywords: ['feedback', 'issue'] },
  { id: 'learn', label: 'Learn', keywords: ['lessons', 'courses', 'tutorials'] },
  { id: 'help', label: 'Help', keywords: ['docs', 'reference'] }
]

export interface ShellPaletteDeps {
  /** Show a side panel. */
  openView: (id: string) => void
  /** Whether this is the desktop app (plugins need it). */
  isDesktop: boolean
  /** The current skin, so the other one reads as the obvious choice. */
  theme: 'dark' | 'skeuomorph'
  setTheme: (t: 'dark' | 'skeuomorph') => void
  /** Instruments people can find (hidden ones are left out, as in the catalogue). */
  instruments: readonly InstrumentDef[]
  showInstrument: (id: string) => void
  openInstrumentCatalog: () => void
  /** The help tree. */
  help: readonly HelpNode[]
  openHelp: (articleId: string) => void
}

const DESKTOP_ONLY = {
  reason:
    'This needs the Snakie desktop app, which can reach files and programs on your computer. Everything else works here.',
  next: []
}

/** Every help article in `nodes`, depth first, once each. */
export function helpArticles(nodes: readonly HelpNode[]): HelpNode[] {
  const out: HelpNode[] = []
  const seen = new Set<string>()
  const walk = (list: readonly HelpNode[]): void => {
    for (const n of list) {
      if (n.kind === 'article' && !seen.has(n.id)) {
        seen.add(n.id)
        out.push(n)
      }
      if (n.children) walk(n.children)
    }
  }
  walk(nodes)
  return out
}

/** The shell's palette commands: panels, skin, instruments, help. */
export function shellPaletteCommands(d: ShellPaletteDeps): PaletteCommand[] {
  const panels: PaletteCommand[] = PALETTE_PANELS.map((p) => ({
    id: `panel.${p.id}`,
    title: `Panel: ${p.label}`,
    category: 'Panels',
    keywords: p.keywords,
    guidance: p.desktopOnly && !d.isDesktop ? DESKTOP_ONLY : null,
    run: () => d.openView(p.id)
  }))

  const skins: PaletteCommand[] = [
    {
      id: 'theme.skeuomorph',
      title: 'Theme: Light',
      category: 'View',
      keywords: ['skin', 'appearance', 'parchment', 'colour', 'color'],
      hint: d.theme === 'skeuomorph' ? 'In use now' : undefined,
      run: () => d.setTheme('skeuomorph')
    },
    {
      id: 'theme.dark',
      title: 'Theme: Dark',
      category: 'View',
      keywords: ['skin', 'appearance', 'night', 'colour', 'color'],
      hint: d.theme === 'dark' ? 'In use now' : undefined,
      run: () => d.setTheme('dark')
    }
  ]

  const instruments: PaletteCommand[] = [
    {
      id: 'instruments.catalogue',
      title: 'Browse all instruments',
      category: 'Instruments',
      keywords: ['catalogue', 'catalog', 'tools', 'meters'],
      run: d.openInstrumentCatalog
    },
    ...d.instruments.map((def) => ({
      id: `instrument.${def.id}`,
      title: `Show ${def.name}`,
      category: 'Instruments',
      hint: def.description,
      keywords: ['instrument'],
      run: () => d.showInstrument(def.id)
    }))
  ]

  // The Libraries catalogue (#1456): its own door, like the instruments'.
  const libraries: PaletteCommand[] = [
    {
      id: 'libraries.catalogue',
      title: 'Browse all libraries',
      category: 'Libraries',
      keywords: ['install a library', 'packages', 'modules', 'drivers', 'mip', 'pypi', 'catalogue'],
      run: () => requestLibraryCatalog()
    }
  ]

  const projects: PaletteCommand[] = [
    {
      id: 'project.open-github',
      title: 'Open from GitHub…',
      category: 'Project',
      keywords: ['github', 'repo', 'repository', 'clone', 'download', 'link', 'open project'],
      run: () => requestOpenFromGithub()
    },
    // The desktop publishes with Git, from the Source Control panel.
    ...(IS_WEB
      ? [
          {
            id: 'project.publish-github',
            title: 'Publish to GitHub…',
            category: 'Project' as const,
            keywords: ['github', 'repo', 'repository', 'upload', 'push', 'share project', 'back up'],
            run: () => requestPublishToGithub()
          }
        ]
      : [])
  ]

  const articles: PaletteCommand[] = helpArticles(d.help).map((a) => ({
    id: `help:${a.id}`,
    title: a.title,
    category: 'Help article',
    // "I²C" is typed "i2c": the folded form finds it.
    keywords: [a.meta, a.title.normalize('NFKD')].filter((k): k is string => !!k && k !== a.title),
    // Dozens of them: found by searching, not listed before anything is typed.
    searchOnly: true,
    run: () => d.openHelp(a.id)
  }))

  return [...panels, ...skins, ...instruments, ...libraries, ...projects, ...articles]
}
