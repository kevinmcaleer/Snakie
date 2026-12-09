## Clock cycles

A state machine's clock ticks `freq` times a second, and every instruction takes one tick, plus any delay in `[ ]`.

The program in the editor has two instructions, so one wave takes two cycles. At `freq=2_000_000` that's a million waves a second: 1 MHz, exactly.

| freq | cycles per wave | wave |
|---|---|---|
| 2,000,000 | 2 | 1 MHz |
| 200,000 | 2 | 100 kHz |
| 2,000,000 | 20 | 100 kHz |

## Two ways to slow it down

You can lower `freq`, or add delays so each wave takes more cycles:

```python
set(pins, 1)   [9]   # high for 10 cycles
set(pins, 0)   [9]   # low for 10 cycles
```

Delays are handy when one program needs both quick and slow parts. A lower `freq` is simplest when everything slows down together.

## Challenge: a 100 kHz square wave

Make GP15 a 100 kHz square wave: one wave every 10 µs, high for half of it. Then press **Check my wave**.

```pio-challenge
what: wave
pin: 15
frequency: 100 kHz
duty: 50%
button: Check my wave
hint: Each wave is two instructions. Lower `freq` ten times, or add a `[9]` delay to both lines.
---
import rp2
from machine import Pin


@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def square():
    wrap_target()
    set(pins, 1)
    set(pins, 0)
    wrap()


sm = rp2.StateMachine(0, square, freq=200_000, set_base=Pin(15))
sm.active(1)
```
