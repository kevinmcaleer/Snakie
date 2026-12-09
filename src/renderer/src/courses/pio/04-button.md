## Waiting for a pin

`wait(1, pin, 0)` makes the state machine stop until input pin 0 goes high. Pin 0 here means the first pin from `in_base`, so GP16. It reacts within one cycle, and your Python doesn't have to watch the pin at all.

`wait(0, pin, 0)` waits for it to go low again, so one press is counted once.

## Sending a value to Python

Values travel through two queues, called **FIFOs**:

- `in_(pins, 1)` copies one pin into the **ISR**, the state machine's input register.
- `push()` sends the ISR into the **RX FIFO**, where Python's `sm.get()` picks it up.

The program in the editor reads the pin but never sends it, so `sm.get()` waits forever.

## Watch it in the workbench

Press **Step through it**. The machine stops at `wait`: the green button offers **Set GP16 high**, like pressing the button. Step on and watch the ISR fill.

## Challenge: tell Python about each press

Make the program send a value to Python every time GP16 goes high. Snakie presses the button for you while it checks.

```pio-challenge
press: 16
pushes: 1
button: Check my button
hint: After `in_(pins, 1)`, add `push()` to send the ISR to the RX FIFO.
---
import rp2
from machine import Pin


@rp2.asm_pio()
def button():
    wrap_target()
    wait(1, pin, 0)    # wait for the press
    in_(pins, 1)       # copy the pin into the ISR
    push()             # send it to Python
    wait(0, pin, 0)    # wait for the release
    wrap()


Pin(16, Pin.IN, Pin.PULL_DOWN)
sm = rp2.StateMachine(0, button, freq=2000, in_base=Pin(16))
sm.active(1)
while True:
    sm.get()
    print("Pressed!")
```
