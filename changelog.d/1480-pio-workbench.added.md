- **PIO workbench: step through an `@rp2.asm_pio` program one clock cycle at a
  time, with no board (#1480, #1482–#1486).** A "Step through it" chip sits
  beside every PIO program in the editor (and "PIO workbench" is in the command
  palette); it opens a PIO tab in the console sheet. The editor is the listing:
  the line about to run is highlighted, the machine's values sit at the end of
  it, and clicking an instruction's line number sets a breakpoint. The tab shows
  the state machine as data flowing from the TX FIFO through the OSR, X and Y
  to the pins and back through the ISR and RX FIFO, says what every cycle did
  in one sentence, and draws a timing diagram you can rewind (click) and
  measure (drag), with Copy as VCD. When the machine waits, Step still works and
  the green action is what lets it carry on (put the next value your own code
  puts, take a value, change the pin, set or clear the IRQ flag). New pure
  modules in `src/shared/pio/`: a reader that assembles `@rp2.asm_pio` bodies to
  the same 16-bit words as MicroPython's `rp2.py`, with a line map and clear
  errors for what it won't guess; a one-state-machine RP2040 emulator (all nine
  instructions, side-set, delay, wrap, autopush/autopull, joined FIFOs, IRQ
  flags, `exec`) with immutable state; and plain-words explanations. Four new
  bundled examples: `pio_blink`, `pio_square_wave`, `pio_neopixel`,
  `pio_uart_tx`. Not yet: several state machines and RP2350 instructions
  (#1487), `import rp2` on the virtual board (#1488).
