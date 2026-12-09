- **Make faster and Time this function (#1476, #1477).** Right-click a function
  (or use the command palette) for **Make faster…**: one card with the whole
  ladder — `@micropython.native`, viper and an inline-assembler starter — each
  with its trade-off, its rough gain and a preview of the change. Snakie asks
  the connected board which of them its firmware can compile; a rung the board
  can't run is never hidden or greyed out, it gets a plain warning and the
  better next step (no board: Connect board, or apply without checking). The
  native, viper and assembler lightbulbs now open the same card.
  **Time this function** runs one function on the board in timed batches
  (stopping a running program first) and reports the median per call. Only the
  file's imports, assignments, functions and classes are sent, never its main
  loop, and arguments come from a call already in the file (`checksum(frame)`)
  or one you type. Results show in a new **Timing** tab in the console sheet
  (phone sheet too) and as a line above the function, so a run after Make
  faster reads as before → after. The board capability probe, which nothing
  had been calling, now runs when the card opens.
