- **Assembler workbench, and asm_thumb on the virtual board (#1471).** A
  "Step through it" chip beside every `@micropython.asm_thumb` def (and the
  palette) opens an **Asm** tab in the console sheet, laid out like the PIO
  workbench: Step (F10), Step over loop, Run (F8) with speeds, Reset, one
  sentence for every step, the editor as the listing (current line, the
  values it will use, gutter breakpoints), registers grouped as arguments /
  working / flags / where it is, a memory strip of the buffer it reads, and a
  timing strip to rewind and measure. Runs in a new TypeScript Thumb emulator
  (`src/shared/thumb/`) for the instructions MicroPython's assembler accepts,
  as a Pico (Cortex-M0+) or Pico 2 (Cortex-M33, Thumb-2 and float), with
  cycle counts from the Arm manuals. Arguments come from a call in the file,
  worked out from the assignments above it, and can be edited. Unaligned
  word reads on the M0+, reads past a buffer, stack overflow, writes to bytes
  and loops that never end stop with a plain sentence and, where there's one,
  a fix ("Use ldrb instead"). The virtual board now runs asm_thumb functions:
  the sim program runner swaps each for a stub that calls the emulator
  through the WebAssembly port's `js` module (line numbers kept, buffers
  copied back). Four examples: asm_checksum, asm_add, asm_count_bits,
  asm_reverse.
