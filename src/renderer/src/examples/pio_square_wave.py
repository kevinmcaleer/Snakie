# A 1 MHz square wave with exact timing.
# Each instruction takes one clock cycle, so
# two instructions make one wave: at 2 MHz
# that's 1 MHz, with no jitter from Python.
# Measure it on the timing diagram, or with a
# scope on GP15.

import rp2
from machine import Pin


@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def square():
    wrap_target()
    set(pins, 1)   # high for one cycle
    set(pins, 0)   # low for one cycle
    wrap()


sm = rp2.StateMachine(0, square, freq=2_000_000, set_base=Pin(15))
sm.active(1)
