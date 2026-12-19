/**
 * Find a board's newest CircuitPython build from the web app (see
 * `shared/circuitpython-build.ts`). Resolves null when no catalog could be read
 * or none lists the board; the flasher then points at circuitpython.org.
 */
import {
  CIRCUITPYTHON_WEB_CATALOGS,
  circuitPythonBuildFor,
  type CircuitPythonBuild
} from '../../../../shared/circuitpython-build'

export async function findCircuitPythonBuild(
  boardId: string,
  fetcher: (url: string) => Promise<Response> = (u) => fetch(u)
): Promise<CircuitPythonBuild | null> {
  const catalogs = await Promise.all(
    CIRCUITPYTHON_WEB_CATALOGS.map(async (url) => {
      try {
        const res = await fetcher(url)
        if (!res.ok) return []
        const raw = (await res.json()) as unknown
        return Array.isArray(raw) ? raw : []
      } catch {
        return []
      }
    })
  )
  return circuitPythonBuildFor(catalogs, boardId)
}
