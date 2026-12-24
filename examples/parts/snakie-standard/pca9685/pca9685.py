# SPDX-License-Identifier: MIT
"""PCA9685 16-channel servo and LED driver for MicroPython.

One I2C board, sixteen PWM outputs. Every output shares one frequency: 50 Hz
suits servos, 1000 Hz suits LEDs.

    from machine import I2C, Pin
    from pca9685 import PCA9685

    # Example pins for a Raspberry Pi Pico. Check your own board.
    i2c = I2C(0, sda=Pin(4), scl=Pin(5))
    pca = PCA9685(i2c)

    pca.angle(0, 90)            # servo on the first output to 90 degrees
    head = pca.servo(1)         # or keep a name for each servo
    head.angle(45)
    pca.off()                   # let every servo go

Channels count from 0 to 15, as printed on most boards. The first output (S1 on
the Snakie drawing) is channel 0 and the last (S16) is channel 15.

For LEDs:

    pca.freq(1000)
    pca.duty_u16(0, 32768)      # half brightness

Making a PCA9685 switches every output off, so nothing moves until you ask it to.
Servos take their power from V+, never from the board's 3V3 pin.
"""

import time

__version__ = "1.0.0"

_MODE1 = 0x00
_MODE2 = 0x01
_LED0 = 0x06
_ALL_LED = 0xFA
_PRESCALE = 0xFE

_RESTART = 0x80
_SLEEP = 0x10
_AUTO_INC = 0x20
_ALLCALL = 0x01
_OUTDRV = 0x04
_FULL = 0x1000

_OSC_MHZ = 25  # the chip's internal clock

CHANNELS = 16


def prescale_for(freq):
    """The prescaler register value for `freq` Hz (about 24 to 1526). Pure."""
    if freq <= 0:
        raise ValueError("freq must be above 0 Hz")
    pre = int(_OSC_MHZ * 1000000 / (4096 * freq) + 0.5) - 1
    return 3 if pre < 3 else 255 if pre > 255 else pre


def pulse_counts(us, prescale):
    """How many of a cycle's 4096 steps make a pulse `us` microseconds long. Pure."""
    counts = int(us * _OSC_MHZ / (prescale + 1) + 0.5)
    return 0 if counts < 0 else 4096 if counts > 4096 else counts


def channel_bytes(counts):
    """The four register bytes for an output that is on for `counts` steps. Pure."""
    if counts <= 0:
        on, off = 0, _FULL  # fully off
    elif counts >= 4096:
        on, off = _FULL, 0  # fully on
    else:
        on, off = 0, counts
    return bytes((on & 0xFF, on >> 8, off & 0xFF, off >> 8))


class PCA9685:
    """A PCA9685 board on an I2C bus."""

    def __init__(self, i2c, address=0x40, freq=50):
        self._i2c = i2c
        self.address = address
        try:
            self._write(_MODE1, _AUTO_INC | _ALLCALL)
        except OSError:
            raise OSError(
                "No PCA9685 at address 0x%02x. Check SDA, SCL, GND and VCC." % address
            )
        self._write(_MODE2, _OUTDRV)
        self.off()
        self.freq(freq)

    def _write(self, reg, value):
        self._i2c.writeto_mem(self.address, reg, bytes((value,)))

    def _check(self, channel):
        if not 0 <= channel < CHANNELS:
            raise ValueError("channel must be 0 to 15")
        return channel

    def freq(self, hz=None):
        """Get the frequency in Hz, or set it for all sixteen outputs."""
        if hz is not None:
            self._prescale = prescale_for(hz)
            # The prescaler can only be written while the chip sleeps.
            self._write(_MODE1, _AUTO_INC | _ALLCALL | _SLEEP)
            self._write(_PRESCALE, self._prescale)
            self._write(_MODE1, _AUTO_INC | _ALLCALL)
            time.sleep_us(500)  # the oscillator needs this to start again
            # Outputs that were running pause while the chip sleeps: resume them.
            self._write(_MODE1, _AUTO_INC | _ALLCALL | _RESTART)
        return _OSC_MHZ * 1000000 / (4096 * (self._prescale + 1))

    def _set(self, channel, counts):
        self._i2c.writeto_mem(
            self.address, _LED0 + 4 * self._check(channel), channel_bytes(counts)
        )

    def duty_u16(self, channel, duty):
        """Set how long an output is on, 0 (off) to 65535 (always on)."""
        duty = 0 if duty < 0 else 65535 if duty > 65535 else int(duty)
        self._set(channel, (duty * 4096 + 32767) // 65535)

    def write_us(self, channel, us):
        """Send a servo pulse `us` microseconds long."""
        self._set(channel, pulse_counts(us, self._prescale))

    def angle(self, channel, deg, min_us=500, max_us=2500, max_angle=180):
        """Turn the servo on `channel` to `deg` degrees."""
        deg = 0 if deg < 0 else max_angle if deg > max_angle else deg
        self.write_us(channel, min_us + (max_us - min_us) * deg / max_angle)
        return deg

    def servo(self, channel, min_us=500, max_us=2500, max_angle=180):
        """A `Servo` for one output, so your code can give it a name."""
        return Servo(self, channel, min_us, max_us, max_angle)

    def off(self, channel=None):
        """Switch one output off, or all of them. A servo stops holding."""
        reg = _ALL_LED if channel is None else _LED0 + 4 * self._check(channel)
        self._i2c.writeto_mem(self.address, reg, channel_bytes(0))


class Servo:
    """One servo on a PCA9685 output. Make it with `pca.servo(channel)`."""

    def __init__(self, pca, channel, min_us=500, max_us=2500, max_angle=180):
        self._pca = pca
        self.channel = pca._check(channel)
        self.min_us = min_us
        self.max_us = max_us
        self.max_angle = max_angle
        self._angle = None

    def angle(self, deg=None):
        """Get the last angle asked for, or turn to a new one."""
        if deg is not None:
            self._angle = self._pca.angle(
                self.channel, deg, self.min_us, self.max_us, self.max_angle
            )
        return self._angle

    def write_us(self, us):
        """Send a raw pulse, kept between `min_us` and `max_us`."""
        us = self.min_us if us < self.min_us else self.max_us if us > self.max_us else us
        self._pca.write_us(self.channel, us)

    def detach(self):
        """Stop holding the position."""
        self._pca.off(self.channel)
