- **A quiet first minute for new users (#1361).** A brand-new user's first open
  is now about one thing: the starter `main.py` and a gently pulsing Run. The
  simulated-device callout (and, on phones, the floating board) waits for the
  first Run; the coffee nudge never appears in the first session and waits for a
  later day and a few runs; first-session status-bar tips come from a new
  beginner set (Run, Stop, Learn) marked `beginner: true` in `status-tips.yaml`;
  and the Plotter starts folded for new users, unfolding by itself once the
  program prints a few lines of numbers. "New" is decided once per page load
  (`lib/first-minute.ts`): a stored `snakie.firstSeen`, or any older
  `snakie.*` key, means a returning user, who sees no change.
