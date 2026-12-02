# Blink the board's LED.
# Change 0.5 to set the speed.

from machine import Pin
from time import sleep

led = Pin("LED", Pin.OUT)

while True:
    led.toggle()
    print("LED on" if led.value() else "LED off")
    sleep(0.5)
