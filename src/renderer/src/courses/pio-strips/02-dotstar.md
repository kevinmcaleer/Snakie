## A clock and a data wire

A DotStar (<abbr tabindex="0" title="A small chip inside each DotStar LED that reads colours from a data wire and a clock wire">APA102</abbr>) has two inputs: **data** and **clock**. The LED reads the data pin each time the clock goes high, so the speed doesn't have to be exact, only steady. That makes the <abbr tabindex="0" title="Programmable input/output: small helpers in the chip that run tiny programs with exact timing">PIO</abbr> program tiny:

- `out(pins, 1) .side(0)` puts the next bit on the data pin (GP3) with the clock (GP2) low.
- `nop() .side(1)` raises the clock: the LED reads the bit.

There is no `wrap_target()` or `wrap()`: a program wraps from its end to its start anyway.

## The frames

Each DotStar takes 32 bits: `0xFF` (or `0xE0` plus a brightness from 0 to 31), then **blue, green, red**. Before the LEDs comes a start frame of 32 zeros, and after them an end frame of ones.

```python
sm.put(0x00000000)   # start
sm.put(0xE5000080)   # brightness 5 of 31, dim red
sm.put(0xFFFFFFFF)   # end
```

## Challenge: a steady clock

Two cycles per bit at `freq=10_000_000` makes a 5 MHz clock: one tick every 0.2 µs. Step through it, then check that the clock on GP2 ticks at that speed.

```pio-challenge
what: clock tick
pin: 2
period: 0.2 us
duty: 50%
button: Check my clock
hint: The clock is high for one instruction and low for one. Make sure there are exactly two instructions and `freq=10_000_000`.
---
import rp2
from machine import Pin


@rp2.asm_pio(sideset_init=rp2.PIO.OUT_LOW, out_init=rp2.PIO.OUT_LOW,
             out_shiftdir=rp2.PIO.SHIFT_LEFT,
             autopull=True, pull_thresh=32)
def apa102():
    out(pins, 1)   .side(0)
    nop()          .side(1)


sm = rp2.StateMachine(0, apa102, freq=10_000_000,
                      out_base=Pin(3), sideset_base=Pin(2))
sm.active(1)

sm.put(0x00000000)
sm.put(0xFF0000FF)
sm.put(0xFFFFFFFF)
```
