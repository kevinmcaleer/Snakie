## How a WS2812 hears a bit

Each LED in a <abbr tabindex="0" title="A small chip inside each LED that reads colours from one data wire (NeoPixels use it)">WS2812</abbr> strip listens to one data wire. Every bit is a pulse, 1.25 µs long:

- a **0** is a short high (about 0.3 µs) then a long low;
- a **1** is a long high (about 0.8 µs) then a short low.

Each LED keeps the first 24 bits (green, red, blue) and passes the rest along. Python can't make pulses that short and steady. <abbr tabindex="0" title="Programmable input/output: small helpers in the chip that run tiny programs with exact timing">PIO</abbr> can.

## Every bit starts high

The program in the editor is the start of a driver. At `freq=8_000_000` one cycle is 0.125 µs, so a bit is 10 cycles, split into three parts: `T3` low, `T1` high, `T2` either.

- `out(x, 1) .side(0) [T3 - 1]` takes the next colour bit into X, with the pin low.
- `nop() .side(1) [T1 - 1]` raises the pin: every bit starts high.
- `nop() .side(1) [T2 - 1]` keeps it high, for now, whatever the bit was.

`autopull=True, pull_thresh=24` refills the <abbr tabindex="0" title="Output shift register: where pull() puts a value so out() can send its bits">OSR</abbr> from Python every 24 bits, so the program never needs a `pull()`.

Press **Step through it**: every bit looks the same, a long high. That's a strip full of 1s: white.

## Make a 0 short

Now make the middle part depend on the bit. Replace the two `nop()` lines with these, which jump to `do_zero` when X is 0:

```python
    label("bitloop")
    out(x, 1)               .side(0)    [T3 - 1]
    jmp(not_x, "do_zero")   .side(1)    [T1 - 1]   # pin high
    jmp("bitloop")          .side(1)    [T2 - 1]   # a 1: stay high
    label("do_zero")
    nop()                   .side(0)    [T2 - 1]   # a 0: go low early
```

Keep `wrap_target()` above them and `wrap()` below. A 1 stays high for `T1 + T2` cycles; a 0 only for `T1`. Step through it again and compare the pulses in the timing diagram.

## Challenge: WS2812 speed

The strip expects one bit every 1.25 µs, and the shortest pulse (a 0's high) should be about 0.25 µs. Check your driver.

```pio-challenge
what: bit
pin: 22
period: 1.25 us
shortest: 0.25 us
button: Check my driver
hint: A bit is 10 cycles (T1 + T2 + T3). At 8 MHz each cycle is 0.125 µs. Check that `freq` is 8_000_000 and that a 0 goes low after `T1`.
---
import rp2
from machine import Pin


@rp2.asm_pio(sideset_init=rp2.PIO.OUT_LOW,
             out_shiftdir=rp2.PIO.SHIFT_LEFT,
             autopull=True, pull_thresh=24)
def ws2812():
    T1 = 2
    T2 = 5
    T3 = 3
    wrap_target()
    label("bitloop")
    out(x, 1)               .side(0)    [T3 - 1]
    jmp(not_x, "do_zero")   .side(1)    [T1 - 1]
    jmp("bitloop")          .side(1)    [T2 - 1]
    label("do_zero")
    nop()                   .side(0)    [T2 - 1]
    wrap()


sm = rp2.StateMachine(0, ws2812, freq=8_000_000, sideset_base=Pin(22))
sm.active(1)
sm.put(0x00FF00, 8)   # one LED, red
```

## What next

You built the driver every NeoPixel library uses. The **LED strips with PIO** course carries on: colours for a whole strip, DotStar LEDs, animations and power.
