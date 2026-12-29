# Pimoroni Tiny FX

A small RP2040 board (PIM718) for lighting up models and dioramas: six mono LED
outputs, one RGB LED output, a speaker amp and a sensor port. 31.2 × 23.2 mm,
**3.3 V** logic, no soldering. The wireless **Tiny FX W** (PIM728) has the same
connectors on the same pins.

## Connectors

| Socket | Pins, left to right or top to bottom |
|---|---|
| **1 to 6** | LED −, 5V. Driven by **GP3, GP2, GP4, GP5, GP8, GP9** (note 1 is GP3 and 2 is GP2) |
| **RGB** | B (GP15), G (GP14), R (GP13), 5V |
| **5V** | 5V in, GND. 3 to 6 V, 1 A at most |
| **QW/ST** | GND, 3V3, SDA (GP16), SCL (GP17), on I2C0 |
| **- S +** | GND, signal (GP26, also ADC0), 3V3 |
| **AUDIO** | Speaker + and −, from the 3 W amp (PicoBlade-style plug) |

The LED outputs switch the **negative** side of an LED. Set the pin high to light
it. Each output's small LED on the board lights with it. Buttons: **BOOT** is
also a user button on **GP22** (low when pressed).

Inside the board: speaker amp I2S data GP18, bit clock GP19, word clock GP20,
amp enable GP21, and supply voltage sensing on GP28.

## MicroPython

```python
from machine import Pin, PWM
import time

one = PWM(Pin(3), freq=1000)      # output 1

while True:
    for level in range(0, 65536, 2048):
        one.duty_u16(level)
        time.sleep(0.02)
```

With Pimoroni's firmware you also get their effects:

```python
from tiny_fx import TinyFX

tiny = TinyFX()
tiny.one.brightness(0.5)
tiny.rgb.set_rgb(255, 0, 0)
```

⚠️ Not for addressable LEDs (NeoPixels). Use the Mighty FX for those.

⚠️ GPIO and the sensor signal are **3.3 V** only.

## Links

- [Product page](https://shop.pimoroni.com/products/tinyfx)
- [Pinout diagram (PDF)](https://cdn.shopify.com/s/files/1/0174/1800/files/tinyfx_pinout_diagram.pdf)
- [Schematic (PDF)](https://cdn.shopify.com/s/files/1/0174/1800/files/Pimoroni_Tiny_FX_Schematic.pdf)
- [Firmware and examples](https://github.com/pimoroni/picofx)
