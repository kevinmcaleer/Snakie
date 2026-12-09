## Read the program

The program in the editor blinks the Pico's LED. Line by line:

- `@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)` says "this is a <abbr tabindex="0" title="Programmable input/output: small helpers in the chip that run tiny programs with exact timing">PIO</abbr> program, and the pin it sets starts as a low output".
- `wrap_target()` and `wrap()` mark a loop: after the last instruction, go back to the first. It costs no time at all.
- `set(pins, 1)` puts the pin high. `set(pins, 0)` puts it low.
- `[31]` after an instruction means "then wait 31 more cycles". So each line takes 32 cycles.

## Set the speed and the pin

The last lines start a state machine with that program:

```python
sm = rp2.StateMachine(0, blink, freq=2000, set_base=Pin(25))
sm.active(1)
```

- `freq=2000` runs it at 2000 cycles a second, the slowest a state machine can go.
- `set_base=Pin(25)` says which pin `set(pins, …)` changes: GP25, the Pico's LED.

Two lines of 32 cycles is 64 cycles a blink. At 2000 a second that's 32 ms a blink, about 31 blinks a second: too fast to see clearly.

## Watch it

Press **Step through it** beside `def blink`. Press **Step 8** a few times: the delay counts down, then the pin changes. Look at the timing diagram: you can drag across it to measure.

## Challenge: blink at 2 Hz

Make the LED blink twice a second: on for 0.25 s, off for 0.25 s. Edit the program, then press **Check my blink**.

```pio-challenge
what: blink
pin: 25
period: 0.5 s
duty: 50%
button: Check my blink
hint: PIO can't run slower than about 2 kHz, and a delay can't be longer than 31. Make it wait longer with a loop: put a number in X with `set(x, 15)`, then count it down with `jmp(x_dec, "label")` and a delay.
---
import rp2
from machine import Pin


@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def blink():
    wrap_target()
    set(pins, 1)
    set(x, 15)
    label("on")
    jmp(x_dec, "on")    [31]   # 16 times 32 cycles
    set(pins, 0)
    set(x, 15)
    label("off")
    jmp(x_dec, "off")   [31]
    wrap()


sm = rp2.StateMachine(0, blink, freq=2000, set_base=Pin(25))
sm.active(1)
```
