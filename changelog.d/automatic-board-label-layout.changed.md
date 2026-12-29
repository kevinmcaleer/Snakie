- **Board labels lay themselves out.** Labels on boards and parts no longer print
  over each other. Pin labels get their place first, then connectors, then LEDs
  and NeoPixels, then buttons. A label in the way moves to the nearest clear
  spot, with a line back if it moves far, or uses its short name. If nothing is
  clear it isn't printed, and hovering the component still names it. The mini
  board, Electronics and the Part editor share one layout. Hand-placed labels
  stay put unless they cover a pin label; "Place label automatically" in the Part editor hands one back.
- Connector contact labels are sized to the socket's own pitch, and a side-on
  socket's labels no longer land on top of each other.
