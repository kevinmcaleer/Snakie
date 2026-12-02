import { useEffect, useRef } from 'react'
import { claimAiBarSlot, releaseAiBarSlot } from '../lib/ai-tab'

/** Where the Ask AI tab's own controls go in a sheet's bar (#1407). */
export function AiBarSlot(): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    claimAiBarSlot(el)
    return () => releaseAiBarSlot(el)
  }, [])
  return <div ref={ref} className="ai-bar-slot" />
}
