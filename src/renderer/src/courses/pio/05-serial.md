## Serial, one bit at a time

A serial (<abbr tabindex="0" title="Universal asynchronous receiver-transmitter: the hardware behind serial ports">UART</abbr>) line rests high. To send a byte it goes low for one bit time (the **start bit**), sends the 8 bits lowest first, then goes high for one bit time (the **stop bit**). At 115200 baud a bit lasts 8.68 µs, and every bit must be the same length.

## Three new ideas

- `pull()` takes the next value Python `sm.put()` into the **<abbr tabindex="0" title="Output shift register: where pull() puts a value so out() can send its bits">OSR</abbr>**, the output register. If there's nothing yet, it waits.
- `out(pins, 1)` shifts one bit out of the OSR onto the pin.
- `.side(0)` and `.side(1)` set another pin *at the same time* as the instruction, for free. Here the side-set pin is the same <abbr tabindex="0" title="Transmit: the direction from Python to the state machine, or the pin that sends serial">TX</abbr> pin, so start and stop bits need no extra instructions.

Each bit is 8 cycles: `out(pins, 1) [6]` is 7, and the `jmp` that loops is 1. So `freq=8 * 115200` gives 115200 baud.

## Watch the letters go

Press **Step through it**. The machine waits at `pull()`; the green button offers **Put "H"**, the first letter the program sends. Press **Step 8** and watch the bits appear on GP0 in the timing diagram.

## Challenge: 9600 baud

Lots of older modules, like GPS receivers, talk at 9600 baud. Change the program to send at 9600 baud: each bit should last 104 µs.

```pio-challenge
pin: 0
shortest: 104.2 us
tolerance: 2%
button: Check my serial
hint: Each bit is 8 cycles, so `freq` should be 8 times the baud rate.
---
import rp2
from machine import Pin


@rp2.asm_pio(sideset_init=rp2.PIO.OUT_HIGH,
             out_init=rp2.PIO.OUT_HIGH,
             out_shiftdir=rp2.PIO.SHIFT_RIGHT)
def uart_tx():
    pull()
    set(x, 7)  .side(0)  [7]
    label("bitloop")
    out(pins, 1)         [6]
    jmp(x_dec, "bitloop")
    nop()      .side(1)  [6]


sm = rp2.StateMachine(0, uart_tx, freq=8 * 9600,
                      sideset_base=Pin(0), out_base=Pin(0))
sm.active(1)

for c in "Hi\r\n":
    sm.put(ord(c))
```
