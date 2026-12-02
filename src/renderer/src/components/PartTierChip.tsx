import type { JSX } from 'react'
import { TIER_COPY, type PartTier } from '../../../shared/part-tier'
import './PartTierChip.css'

/**
 * A part's tier as a small chip (#1440): Verified, Community or On this
 * computer. Calm colours on purpose: community is not a warning, and green is
 * kept for things you can press. The one-line explanation rides the title.
 */
export function PartTierChip({ tier, className = '' }: { tier: PartTier; className?: string }): JSX.Element {
  const copy = TIER_COPY[tier]
  return (
    <span className={`ptier ptier--${tier} ${className}`.trim()} title={copy.explain}>
      {tier === 'verified' && (
        <svg viewBox="0 0 16 16" className="ptier__tick" aria-hidden="true" focusable="false">
          <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {copy.label}
    </span>
  )
}

/**
 * The completeness dots (#1438, Kev picked "dots" 2026-12-02): one dot per
 * optional item that applies to the part, filled when it is done.
 */
export function CompletenessDots({ done, total }: { done: number; total: number }): JSX.Element {
  return (
    <span className="pdots" role="img" aria-label={`${done} of ${total} details added`} title={`${done} of ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <i key={i} className={i < done ? 'is-on' : undefined} />
      ))}
    </span>
  )
}
