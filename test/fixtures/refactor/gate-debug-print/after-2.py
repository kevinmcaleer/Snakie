# Blink, and report the LED on every pass.

from machine import Pin
from time import sleep, ticks_ms, ticks_diff

DEBUG = False  # True shows the debug prints again

led = Pin("LED", Pin.OUT)

last_tick = ticks_ms()
while True:
    if ticks_diff(ticks_ms(), last_tick) >= 500:
        led.toggle()
        last_tick = ticks_ms()
    if DEBUG:
        print("LED on" if led.value() else "LED off")
    if DEBUG:
        print(
            "tick",  # a comment inside the call
            last_tick,
        )
