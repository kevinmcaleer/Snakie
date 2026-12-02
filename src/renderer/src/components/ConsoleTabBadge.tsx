import { useProgramRunning } from '../lib/ai-tab'
import { useLastError } from '../lib/error-card-store'

/**
 * On the Console tab while another tab shows (#1407): a green "running" while
 * a program runs, or a red dot when it stopped with an error that has a card
 * waiting. Output never stops; this just says there is some to see.
 */
export function ConsoleTabBadge({ short = false }: { short?: boolean }): JSX.Element | null {
  const running = useProgramRunning()
  const err = useLastError()
  if (err && !err.fixed && !err.dismissed)
    return (
      <span
        className="tab-badge tab-badge--error"
        role="img"
        aria-label="stopped with an error"
        title="Your program stopped with an error"
      >
        <i />
      </span>
    )
  // A traceback means the run ended, whatever the run state still says.
  if (running && !err)
    return (
      <span
        className="tab-badge tab-badge--running"
        role="img"
        aria-label="running"
        title="Your program is running"
      >
        <i />
        {!short && <span aria-hidden="true">running</span>}
      </span>
    )
  return null
}
