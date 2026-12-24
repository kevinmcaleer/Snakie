# SPDX-License-Identifier: MIT
"""MX1508 dual motor driver for MicroPython.

Two DC motors, two pins each. Speeds run from -100 (full reverse) to 100 (full
forward).

    from mx1508 import MX1508

    robot = MX1508(0, 1, 4, 5)     # IN1, IN2, IN3, IN4 as GPIO numbers
    robot.drive(75, 75)            # both motors forward at 75%
    robot.drive(50, -50)           # turn on the spot
    robot.stop()

Or one motor on its own:

    from mx1508 import Motor

    wheel = Motor(0, 1)
    wheel.speed(-40)               # reverse at 40%
    wheel.brake()

All four input pins need PWM. The same code drives other boards with two inputs
per motor, such as the DRV8833 and L9110S.
"""

from machine import Pin, PWM

__version__ = "1.0.0"


def duties(speed):
    """The two input duties (0 to 65535) for a speed of -100 to 100. Pure."""
    speed = -100 if speed < -100 else 100 if speed > 100 else speed
    duty = int(abs(speed) * 65535 / 100)
    return (duty, 0) if speed >= 0 else (0, duty)


class Motor:
    """One DC motor on two input pins (GPIO numbers or `Pin`s)."""

    def __init__(self, in1, in2, freq=1000):
        self._a = PWM(in1 if isinstance(in1, Pin) else Pin(in1))
        self._b = PWM(in2 if isinstance(in2, Pin) else Pin(in2))
        self._a.freq(freq)
        self._b.freq(freq)
        self._speed = 0
        self.stop()

    def _write(self, a, b):
        # Drop the input that is going low first, so a change of direction never
        # passes through both high.
        if a:
            self._b.duty_u16(b)
            self._a.duty_u16(a)
        else:
            self._a.duty_u16(a)
            self._b.duty_u16(b)

    def speed(self, percent=None):
        """Get the speed, or set it from -100 (reverse) to 100 (forward)."""
        if percent is not None:
            self._speed = -100 if percent < -100 else 100 if percent > 100 else percent
            self._write(*duties(self._speed))
        return self._speed

    def stop(self):
        """Let the motor coast to a stop."""
        self._speed = 0
        self._write(0, 0)

    def brake(self):
        """Stop the motor quickly."""
        self._speed = 0
        self._write(65535, 65535)

    def deinit(self):
        """Stop, and release the two PWM pins."""
        self.stop()
        self._a.deinit()
        self._b.deinit()


class MX1508:
    """The whole board: `left` is motor A (IN1, IN2), `right` is B (IN3, IN4)."""

    def __init__(self, in1, in2, in3, in4, freq=1000):
        self.left = Motor(in1, in2, freq)
        self.right = Motor(in3, in4, freq)

    def drive(self, left, right):
        """Set both speeds, each from -100 to 100."""
        self.left.speed(left)
        self.right.speed(right)

    def stop(self):
        """Let both motors coast."""
        self.left.stop()
        self.right.stop()

    def brake(self):
        """Stop both motors quickly."""
        self.left.brake()
        self.right.brake()

    def deinit(self):
        """Stop, and release all four pins."""
        self.left.deinit()
        self.right.deinit()
