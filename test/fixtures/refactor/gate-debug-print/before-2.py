# Blink, and report the LED on every pass.

from machine import Pin
from time import sleep, ticks_ms, ticks_diff

led = Pin("LED", Pin.OUT)

last_tick = ticks_ms()
while True:
    if ticks_diff(ticks_ms(), last_tick) >= 500:
        led.toggle()
        last_tick = ticks_ms()
    print("LED on" if led.value() else "LED off")
    print(
        "tick",  # a comment inside the call
        last_tick,
    )
