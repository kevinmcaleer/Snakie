# Dim an LED with PIO: pulse-width modulation.
# The state machine counts 32 steps again and
# again, and turns the LED on for the last
# steps of each count. Send a brightness from
# 0 (off) to 31 (almost full) with sm.put().
#
# On a Pico W or Pico 2 W, wire an LED to GP15
# and change Pin(25) to Pin(15).

import rp2
from machine import Pin


@rp2.asm_pio(sideset_init=rp2.PIO.OUT_LOW)
def pwm():
    pull(noblock)        .side(0)   # newest brightness (or keep the last), LED off
    mov(x, osr)                     # X = brightness
    set(y, 31)                      # 32 steps in each period
    label("count")
    jmp(x_not_y, "skip")
    nop()                .side(1)   # Y reached the brightness: LED on
    label("skip")
    jmp(y_dec, "count")             # next step


# About 2 cycles a step: roughly 30,000 periods a second at 2 MHz.
sm = rp2.StateMachine(0, pwm, freq=2_000_000, sideset_base=Pin(25))
sm.active(1)
sm.put(8)   # brightness: 8 of 31
