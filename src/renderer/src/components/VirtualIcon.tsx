/** A board drawn with a dashed edge: "not a physical board" (#1398). */
export function VirtualIcon({ size = 14 }: { size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <rect
        x="3"
        y="1.5"
        width="10"
        height="13"
        rx="1.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeDasharray="2.2 1.6"
      />
      <circle cx="8" cy="5.2" r="1.4" fill="currentColor" />
    </svg>
  )
}
