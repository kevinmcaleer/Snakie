import { useEffect, useState } from 'react'
import { RUN_RECORDED_EVENT, SESSION, hasRunThisSession, liveRunCount } from '../lib/first-minute'

/**
 * The quiet-first-minute state (#1361) as React state: whether this is the
 * user's first session, whether they have run anything since the page loaded,
 * and the stored run count. Updates the moment a run is recorded.
 */
export function useFirstMinute(): {
  firstSession: boolean
  firstSeen: string
  ranThisSession: boolean
  runs: number
} {
  const [ran, setRan] = useState(hasRunThisSession)
  const [runs, setRuns] = useState(liveRunCount)
  useEffect(() => {
    const on = (): void => {
      setRan(true)
      setRuns(liveRunCount())
    }
    window.addEventListener(RUN_RECORDED_EVENT, on)
    return () => window.removeEventListener(RUN_RECORDED_EVENT, on)
  }, [])
  return {
    firstSession: SESSION.firstSession,
    firstSeen: SESSION.firstSeen,
    ranThisSession: ran,
    runs
  }
}
