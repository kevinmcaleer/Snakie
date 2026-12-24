import { menuPaletteEntries } from '../../../shared/command-palette'
import type { MenuCommand } from '../../../shared/menu-commands'
import { isElectron, isMac } from './platform'

/**
 * SHORTCUT KEYS LIVE IN TOOLTIPS.
 *
 * A button's face says what it does; its tooltip adds the key: "Save main.py
 * (⌘S)". No control prints a key on its face. (The palette and the shortcut
 * sheet list keys, because listing them is what they are for.)
 *
 * A command's key is read from the application menu, where it is bound, so a
 * tooltip can't drift from the real binding.
 */

/**
 * Menu commands whose key also works in a browser tab. There is no native menu
 * there, so only the keys the renderer listens for itself do anything: a
 * tooltip that promised ⌘N would open a browser window instead.
 */
const WEB_KEYS: ReadonlySet<MenuCommand> = new Set<MenuCommand>([
  'file.save',
  'tools.find',
  'view.commandPalette'
])

const cache = new Map<boolean, Map<MenuCommand, string>>()

function menuKeys(mac: boolean): Map<MenuCommand, string> {
  let keys = cache.get(mac)
  if (!keys) {
    keys = new Map()
    for (const e of menuPaletteEntries({ isMac: mac })) if (e.keys) keys.set(e.id, e.keys)
    cache.set(mac, keys)
  }
  return keys
}

/** The key that runs `id` here, as this platform prints it, if there is one. */
export function commandKeys(
  id: MenuCommand,
  env: { mac: boolean; desktop: boolean } = { mac: isMac(), desktop: isElectron() }
): string | undefined {
  if (!env.desktop && !WEB_KEYS.has(id)) return undefined
  return menuKeys(env.mac).get(id)
}

/** A tooltip with its key on the end: "Save main.py (⌘S)". */
export function withKeys(label: string, keys: string | undefined): string {
  return keys ? `${label} (${keys})` : label
}

/** The tooltip for a control that runs a menu command. */
export function commandTitle(
  label: string,
  id: MenuCommand,
  env?: { mac: boolean; desktop: boolean }
): string {
  return withKeys(label, commandKeys(id, env))
}

/** Ctrl or ⌘ with one more key, for keys that aren't in the menu. */
export function modKeys(key: string, mac: boolean = isMac()): string {
  return mac ? `⌘${key}` : `Ctrl+${key}`
}

/** Redo, which every Snakie history binds to Shift with the undo key. */
export function redoKeys(mac: boolean = isMac()): string {
  return mac ? '⌘⇧Z' : 'Ctrl+Shift+Z'
}
