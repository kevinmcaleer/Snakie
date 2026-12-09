# Drive NeoPixels (WS2812) with PIO.
# Each colour bit is one short or one long
# pulse; PIO gets the timing exact while the
# CPU just puts colours in the FIFO.
# Data in on GP22. Colours are 0xGGRRBB.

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
    out(x, 1)               .side(0)    [T3 - 1]   # next bit into X, pin low
    jmp(not_x, "do_zero")   .side(1)    [T1 - 1]   # pin high
    jmp("bitloop")          .side(1)    [T2 - 1]   # a 1: stay high
    label("do_zero")
    nop()                   .side(0)    [T2 - 1]   # a 0: go low early
    wrap()


# 10 cycles per bit at 8 MHz = 800 kHz, the WS2812 speed.
sm = rp2.StateMachine(0, ws2812, freq=8_000_000, sideset_base=Pin(22))
sm.active(1)

# The 24 colour bits go in the top of each 32-bit word, hence << 8.
sm.put(0x00FF00, 8)   # first LED red
sm.put(0xFF0000, 8)   # second LED green
sm.put(0x0000FF, 8)   # third LED blue
