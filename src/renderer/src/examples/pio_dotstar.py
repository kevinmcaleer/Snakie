# Drive DotStar (APA102) LEDs with PIO.
# DotStars take a clock and a data wire: PIO
# puts each bit on the data pin, then raises
# the clock so the LED reads it.
# Clock on GP2, data on GP3.
# Each LED is 0xFF then blue, green, red.

import rp2
from machine import Pin


@rp2.asm_pio(sideset_init=rp2.PIO.OUT_LOW, out_init=rp2.PIO.OUT_LOW,
             out_shiftdir=rp2.PIO.SHIFT_LEFT,
             autopull=True, pull_thresh=32)
def apa102():
    out(pins, 1)   .side(0)   # next bit on the data pin, clock low
    nop()          .side(1)   # clock high: the LED reads the bit


# 2 cycles per bit at 10 MHz = 5 MHz clock.
sm = rp2.StateMachine(0, apa102, freq=10_000_000,
                      out_base=Pin(3), sideset_base=Pin(2))
sm.active(1)

sm.put(0x00000000)   # start: 32 zeros
sm.put(0xFF0000FF)   # first LED red
sm.put(0xFF00FF00)   # second LED green
sm.put(0xFFFF0000)   # third LED blue
sm.put(0xFFFFFFFF)   # end: 32 ones
