# Blink an LED with PIO: a tiny program that
# runs on its own state machine, not the CPU.
# Press "Step through it" beside def blink to
# watch it one clock cycle at a time.
#
# On a Pico W or Pico 2 W the LED is on the
# radio chip, so wire an LED to GP15 and
# change Pin(25) to Pin(15).

import rp2
from machine import Pin
from time import sleep


@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def blink():
    wrap_target()
    set(pins, 1)   [31]   # LED on, then wait 31 more cycles
    nop()          [31]
    nop()          [31]
    nop()          [31]
    nop()          [31]
    set(pins, 0)   [31]   # LED off
    nop()          [31]
    nop()          [31]
    nop()          [31]
    nop()          [31]
    wrap()


# 2000 cycles a second: 160 on, 160 off, about 6 blinks a second.
sm = rp2.StateMachine(0, blink, freq=2000, set_base=Pin(25))
sm.active(1)
sleep(3)
sm.active(0)
