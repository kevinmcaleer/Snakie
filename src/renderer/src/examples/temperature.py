# Read the chip's own temperature sensor.
# Open the Plotter to watch it change.

from machine import ADC
from time import sleep

sensor = ADC(4)

while True:
    volts = sensor.read_u16() * 3.3 / 65535
    celsius = 27 - (volts - 0.706) / 0.001721
    print(round(celsius, 1))
    sleep(1)
