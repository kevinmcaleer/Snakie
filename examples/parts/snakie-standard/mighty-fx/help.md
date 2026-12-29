# Pimoroni Mighty FX

An RP2350B board (PIM800) for lights, sound, screens and movement in models:
seven RGB LED outputs, two SP/CE ports, two LED strip or servo ports, a 3.2 W
speaker amp, a sensor port, Wi-Fi and Bluetooth. 55.2 × 31.2 mm, 16 MB flash,
8 MB PSRAM, **3.3 V** logic, no soldering.

## Connectors

| Socket | Pins, left to right or top to bottom |
|---|---|
| **1 to 7** | B, G, R, + (see the table below) |
| **5V** | 5V in, GND. JST-PH, up to 5.5 V and 2.5 A |
| **L** | GND, 5V, signal (**GP44**) |
| **R** | GND, 5V, signal (**GP45**) |
| **QW/ST** | GND, 3V3, SDA (GP16), SCL (GP17), on I2C0 |
| **SP/CE A** | GND, BL (GP36), DC (GP32), MOSI (GP35), SCK (GP34), CS (GP33), 3V3, supply. SPI0 |
| **SP/CE B** | GND, BL (GP37), DC (GP24), MOSI (GP27), SCK (GP26), CS (GP25), 3V3, supply. SPI1 |
| **- S +** | GND, signal (GP46, also ADC6), 3V3 |
| **AUDIO** | Speaker + and − (PicoBlade-style plug) |

| Output | R | G | B |
|---|---|---|---|
| 1 | GP3 | GP0 | GP1 |
| 2 | GP4 | GP5 | GP2 |
| 3 | GP9 | GP6 | GP7 |
| 4 | GP10 | GP11 | GP8 |
| 5 | GP15 | GP12 | GP13 |
| 6 | GP38 | GP39 | GP14 |
| 7 | GP42 | GP40 | GP41 |

The RGB outputs switch the **negative** side of each LED. Set a pin high to light
it. The **5V on L and R is off** until you set **GP43** high; the white LED
between them shows when it is on. **BOOT** is also a user button on **GP18**
(low when pressed).

Inside the board: speaker amp I2S data GP20, bit clock GP21, word clock GP22,
amp enable GP23, PSRAM chip select GP19, and supply voltage sensing on GP47.

## MicroPython

```python
from machine import Pin
from neopixel import NeoPixel

Pin(43, Pin.OUT, value=1)         # switch on the 5V for L and R
strip = NeoPixel(Pin(44), 10)     # ten LEDs on L
strip.fill((0, 40, 0))
strip.write()
```

With Pimoroni's firmware you also get their effects:

```python
from mighty_fx import MightyFX

mighty = MightyFX(strip_l=10)
mighty.one.set_rgb(255, 0, 0)
mighty.enable_rail()
mighty.strip_l.set_rgb(0, 0, 255, 0)
mighty.strip_l.update()
```

⚠️ Some pins share a PWM channel, so two of them can't fade separately: SP/CE A
with output 7, SP/CE B with outputs 3 and 4, and the two backlights with L and R.

⚠️ Use Pimoroni's own firmware. A Pico 2 build doesn't know about this board's
extra pins, PSRAM or radio.

## Links

- [Product page](https://shop.pimoroni.com/products/mighty-fx)
- [Library reference](https://github.com/pimoroni/picofx/blob/main/docs/mighty_fx_reference.md)
- [Firmware and examples](https://github.com/pimoroni/picofx/releases/latest)
