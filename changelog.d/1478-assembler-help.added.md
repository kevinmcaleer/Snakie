- **Thumb assembler help in the editor (#1478).** Inside `@micropython.asm_thumb`
  functions, instructions, registers and labels get their own colours; hovering
  an instruction shows its forms and ranges, and hovering a register says what
  it holds (arguments, result, low/high). A checker that mirrors MicroPython's
  own assembler (`py/emitinlinethumb.c`, `py/compile.c`) marks what the board
  would refuse, in plain words: high registers where only r0-r7 work,
  immediates that don't fit (`mov` 0-255, 3-operand `add` 0-7, shifts 0-31,
  `ldr`/`ldrh`/`ldrb` offsets), `add`/`sub` with two registers, undefined or
  repeated labels, unknown instructions (with "did you mean"), docstrings and
  Python statements, and argument names other than r0-r3. Thumb-2 and float
  instructions are errors on an RP2040, fine on an RP2350 and a note when the
  board is unknown (chip from the capability probe, else the selected board).
  Quick fixes for `add(r0, r0, r1)`, typos, `movwt` and argument names.
