## Python takes turns

**PIO** stands for **programmable input/output**: a part of the Pico's chip that switches and reads pins with perfect timing. First, the problem it solves.

When Python switches a pin, each line takes a few microseconds, and some take much longer: the board also has to tidy its memory, answer USB and run any interrupts. For a blinking LED you'd never notice. For a signal that must be exact, like an LED strip's data or a serial port, it's too wobbly.

Try it on a board: this toggles GP15 a thousand times and says how long it took.

```python
from machine import Pin
import time

pin = Pin(15, Pin.OUT)
t0 = time.ticks_us()
for i in range(1000):
    pin.toggle()
print("1000 toggles took", time.ticks_diff(time.ticks_us(), t0), "µs")
```

Run it a few times. The number changes each time: that's the wobble.

## A helper with a stopwatch

The Pico's chip has **PIO**. It gives you small helpers called **state machines** that run tiny programs on their own, beside your Python. There are eight on an RP2040 and twelve on an RP2350.

Each one does exactly one instruction every clock cycle, every time. Nothing interrupts it. So if you say "high for one cycle, low for one cycle", that's exactly what the pin does, a million times a second if you like.

You write PIO programs in Python, with `@rp2.asm_pio`. There are only nine kinds of instruction, and the **PIO commands** list in Snakie explains every one.

## Python and PIO side by side

Here's the same job, a pin going high and low, done both ways:

```text
Python   ‾‾‾|___|‾‾‾‾‾|__|‾‾‾|______|‾‾|___   every pulse a bit different
PIO      ‾|_|‾|_|‾|_|‾|_|‾|_|‾|_|‾|_|‾|_|‾|   every pulse exactly the same
```

Your Python still does the thinking: it tells the state machine *what* to send. The state machine handles *when*, to the cycle.

## Step through it

The program in the editor makes a square wave on GP15. Press **Step through it** beside `def square` (or open the **PIO** tab under the editor).

Press **Step** a few times and watch:

- the highlighted line move down the program, then wrap back to the top;
- **GP15** in the timing diagram go high, low, high, low;
- the cycle counter go up by exactly one each step.

That's all PIO is: a very simple, very punctual helper.

```quiz
? Why use PIO instead of Python for an LED strip's data?
- PIO programs are easier to write
* PIO keeps exact timing while Python does other things
- Python can't switch pins
> A state machine runs one instruction per clock cycle, with nothing to interrupt it.
```
