# Light the LED while a button is pressed.
# Wire a button between GP14 and GND.

from machine import Pin
from time import sleep

led = Pin("LED", Pin.OUT)
button = Pin(14, Pin.IN, Pin.PULL_UP)

while True:
    pressed = button.value() == 0
    led.value(pressed)
    print("pressed" if pressed else "up")
    sleep(0.1)
