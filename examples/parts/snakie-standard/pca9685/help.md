# PCA9685 16-channel servo and LED driver

Runs up to **16 servos or LEDs** from two I²C pins. The chip makes the pulses
itself, so servos stay steady while your program does other work.

## Wiring

| Pin | Connect to |
|-----|------------|
| VCC | 3V3 (powers the chip only) |
| GND | GND |
| SDA | SDA (I²C) |
| SCL | SCL (I²C) |
| OE | leave unconnected, or a GPIO: high switches every output off |
| V+ | servo supply, 5 to 6 V |

⚠️ **Power servos from V+**, with a supply that can give each one up to about
an amp. Don't run them from the board's 3V3 pin, and join the grounds together.

## Quick start

Add the `pca9685` library to the board, then:

```python
from machine import I2C, Pin
from pca9685 import PCA9685

i2c = I2C(0, sda=Pin(4), scl=Pin(5))   # Pico pins, check your board
pca = PCA9685(i2c)

pca.angle(0, 90)        # first servo to 90 degrees

head = pca.servo(1)     # or name each servo
head.angle(45)
```

Channels count from 0, so **S1 is channel 0** and S16 is channel 15.

## LEDs

```python
pca.freq(1000)            # one frequency for all sixteen outputs
pca.duty_u16(0, 32768)    # half brightness
```

Servos need 50 Hz (the default), so don't mix servos and 1000 Hz LEDs on one
board.

## Tips

- **No PCA9685 at address 0x40**: check SDA and SCL aren't swapped. The solder
  pads A0 to A5 change the address; pass it as `PCA9685(i2c, address=0x41)`.
- A servo that buzzes at the end of its travel needs narrower limits:
  `pca.servo(0, min_us=600, max_us=2400)`.
- `pca.off()` lets every servo go.
