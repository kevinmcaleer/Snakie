This viper leaf is as fast as Python source gets — the next rung is inline assembly.

```python
@micropython.viper
def crc16(seed: int, data: int) -> int:
    crc = seed ^ (data << 8)
    for _ in range(8):
        if crc & 0x8000:
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF
        else:
            crc = (crc << 1) & 0xFFFF
    return crc
```

## Why it matters

This function has already been through the whole optimisation
ladder. It is a leaf — it calls nothing else in the file — it is integer work,
and it is already carrying `@micropython.viper`, which is the fastest thing
MicroPython can generate from Python source. If it is *still* the bottleneck,
there is exactly one rung left: write the loop in the chip's own instructions
with an inline-assembler decorator.

Snakie will not write that for you, and Snakie never rewrites anything. It
exists to tell you the rung is there, and what standing on it costs:

- **At most four arguments**, and every one of them a machine word. There is
  no argument tuple, no keywords, no defaults.
- **The result comes back in the first register of the calling convention**
  (`r0` on Arm Thumb). One value, one machine word, no return of an object.
- **No Python objects at all.** Not a list, not a string, not an exception.
  You get registers, the memory you were handed a pointer to, and the
  instruction set. A stray object reference is not slow, it is a crash.
- **You are writing for one chip.** The function stops being portable in a way
  nothing else in this catalogue does: move the same file to a different board
  and it will not even import.

That last point is why the hint names the assembler **your board reported**,
never one guessed from the chip's name. An RP2350 boots as either an Arm
Cortex-M33 or a RISC-V Hazard3 depending on how it was flashed, and the same
silicon therefore wants `asm_thumb` or `asm_rv32` on different days. Snakie
asks the firmware, and if the firmware does not offer an inline assembler at
all Snakie says nothing.

To learn the syntax, look up "inline assembler" in the MicroPython
documentation — it lives in the language-reference section, one page per
architecture, listing the exact subset of instructions the compiler accepts.
Read the page for the architecture named in the hint, not the Thumb one by
default.

## Before you apply it

- Snakie points this out but does **not** rewrite it for you — the right fix depends on what your program is for.

## Help while you write it

Inside an `@micropython.asm_thumb` function the editor knows the Thumb
assembler MicroPython accepts:

- **Colours** pick out instructions, registers and labels.
- **Hover** an instruction for the forms it takes and what it does, or a
  register for what it holds (`r0` is your first argument and the result).
- **Squiggles** catch what the board would refuse, in plain words: a high
  register where only `r0`–`r7` work, a number that doesn't fit (`mov` takes
  0–255, `ldr` offsets 0–124 in steps of 4), a branch to a label that doesn't
  exist, `add(r0, r1)` (write `add(r0, r0, r1)`), and Python lines.
- **Your board decides** which instructions exist. Thumb-2 ones like `movw`,
  `sdiv` and the float `v…` instructions work on a Pico 2, not on the original
  Pico (RP2040), and Snakie tells you which you have.

Many squiggles come with a quick fix: click the lightbulb or press Ctrl+. on
the line.

## Step through it

Press **Step through it** beside the `def` (or search the command palette for
*Assembler workbench*) to open the **Asm** tab in the console. It runs the
function in Snakie's Arm emulator, one instruction at a time, with no board:

- The editor shows the line about to run, and the values it will use at the
  end of the line. Click a line number to stop there.
- **Step** (F10) runs one instruction and says what it did. **Step over loop**
  finishes the loop you're in. **Run** (F8) keeps going until a breakpoint or
  the end.
- The registers are grouped by what they're for: the arguments that arrive in
  `r0`–`r3`, the ones you work with, the flags a branch looks at, and where it
  is. The bytes of the buffer it reads are shown as a strip, the ones it has
  read so far in green.
- The function gets what your file passes it (the first call to it), and you
  can change the values.
- Pick **Pico** or **Pico 2** as the chip: they count cycles differently, and
  only the Pico 2 has Thumb-2 and float instructions. Drag across the timing
  strip to measure a loop.
- Anything that would freeze a real board, like a word read from an odd
  address on a Pico or a read past the end of a buffer, stops on that line
  and says why, often with a fix.

Press **Run** on the virtual board and assembler functions run in the same
emulator, as a Pico 2 would.
