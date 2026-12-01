# Fade the board's LED up and down.
# PWM switches the LED on and off very
# fast; the duty sets how bright it looks.

from machine import Pin, PWM
from time import sleep

led = PWM(Pin("LED"))
led.freq(1000)

while True:
    for duty in range(0, 65536, 2048):
        led.duty_u16(duty)
        sleep(0.02)
    for duty in range(65535, -1, -2048):
        led.duty_u16(duty)
        sleep(0.02)
