# Measure how long a pin stays high, with PIO.
# The state machine waits for the pin to go
# high, counts while it stays high, then sends
# the count to your program.
# Each count takes 2 cycles: 2 µs at 1 MHz.
#
# Wire a button between GP16 and 3V3.

import rp2
from machine import Pin


@rp2.asm_pio()
def pulse_in():
    wrap_target()
    mov(x, invert(null))   # X = 0xFFFFFFFF, ready to count down
    wait(1, pin, 0)        # wait for the pulse to start
    label("high")
    jmp(x_dec, "next")     # count one
    label("next")
    jmp(pin, "high")       # still high? keep counting
    mov(isr, invert(x))    # flip X back: how many we counted
    push()                 # send it to your program
    wrap()


Pin(16, Pin.IN, Pin.PULL_DOWN)
sm = rp2.StateMachine(0, pulse_in, freq=1_000_000,
                      in_base=Pin(16), jmp_pin=Pin(16))
sm.active(1)
count = sm.get()   # waits for one press
print("High for", count * 2, "microseconds")
