/**
 * EXAMPLES THAT SHIP INSIDE SNAKIE (#1392).
 *
 * Small programs that run as they are, on a Pico or the virtual board, which
 * an action link can open in a new tab: `[Fade the LED](snakie:open-example/fade)`.
 * One `.py` file each in this folder; the file name (without `.py`) is the id
 * and the tab's name.
 */

const files = import.meta.glob('./*.py', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

export interface Example {
  /** The id in a link: `snakie:open-example/<id>`. */
  id: string
  /** The tab's name. */
  name: string
  code: string
}

export const EXAMPLES: readonly Example[] = Object.entries(files)
  .map(([path, code]) => {
    const name = path.replace(/^.*\//, '')
    return { id: name.replace(/\.py$/, ''), name, code }
  })
  .sort((a, b) => a.id.localeCompare(b.id))

export const EXAMPLE_IDS: readonly string[] = EXAMPLES.map((e) => e.id)

export function findExample(id: string): Example | undefined {
  return EXAMPLES.find((e) => e.id === id)
}
