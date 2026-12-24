"""Unit tests for the PCA9685 and MX1508 drivers that ship with their parts.

Both are MicroPython, so a small fake ``machine`` module and a fake I2C bus stand
in for the board. Run from the repo root::

    PYTHONPATH=python python3 -m unittest discover -s python/tests
"""

import importlib.util
import os
import sys
import time
import types
import unittest
from unittest import mock

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
_PARTS = os.path.join(_REPO_ROOT, "examples", "parts", "snakie-standard")


class _Pin:
    def __init__(self, n):
        self.n = n


class _PWM:
    log = []

    def __init__(self, pin):
        self.pin = pin
        self.duty = None
        self.freq_hz = None

    def freq(self, hz):
        self.freq_hz = hz

    def duty_u16(self, duty):
        self.duty = duty
        _PWM.log.append((self.pin.n, duty))

    def deinit(self):
        self.pin = None


class _Bus:
    """Keeps the PCA9685's registers, and every write in order."""

    def __init__(self, address=0x40):
        self.address = address
        self.regs = {}
        self.writes = []

    def writeto_mem(self, address, reg, data):
        if address != self.address:
            raise OSError(5)
        self.writes.append((reg, bytes(data)))
        for i, b in enumerate(data):
            self.regs[reg + i] = b

    def channel(self, n):
        base = 6 + 4 * n
        r = self.regs
        return (r[base] | r[base + 1] << 8, r[base + 2] | r[base + 3] << 8)


def _load(part, name):
    machine = types.ModuleType("machine")
    machine.Pin = _Pin
    machine.PWM = _PWM
    # No __pycache__ beside the driver: the part folder ships as-is.
    with mock.patch.dict(sys.modules, {"machine": machine}), mock.patch.object(
        sys, "dont_write_bytecode", True
    ):
        spec = importlib.util.spec_from_file_location(
            name + "_under_test", os.path.join(_PARTS, part, name + ".py")
        )
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod


pca9685 = _load("pca9685", "pca9685")
mx1508 = _load("mx1508", "mx1508")


class TestPca9685(unittest.TestCase):
    def setUp(self):
        patch = mock.patch.object(time, "sleep_us", lambda us: None, create=True)
        patch.start()
        self.addCleanup(patch.stop)
        self.bus = _Bus()
        self.pca = pca9685.PCA9685(self.bus)

    def test_prescale_matches_the_datasheet(self):
        # Datasheet 7.3.5: 200 Hz from 25 MHz is 0x1E, and 3 is the lowest allowed.
        self.assertEqual(pca9685.prescale_for(200), 0x1E)
        self.assertEqual(pca9685.prescale_for(50), 121)
        self.assertEqual(pca9685.prescale_for(100000), 3)
        self.assertEqual(pca9685.prescale_for(1), 255)
        with self.assertRaises(ValueError):
            pca9685.prescale_for(0)

    def test_everything_is_off_before_the_clock_starts(self):
        regs = [reg for reg, _ in self.bus.writes]
        self.assertEqual(self.bus.writes[regs.index(0xFA)][1], b"\x00\x00\x00\x10")
        self.assertLess(regs.index(0xFA), regs.index(0xFE))

    def test_the_prescaler_is_written_asleep_and_outputs_resume(self):
        i = [reg for reg, _ in self.bus.writes].index(0xFE)
        self.assertTrue(self.bus.writes[i - 1][1][0] & 0x10)
        self.assertFalse(self.bus.writes[i + 1][1][0] & 0x10)
        self.assertTrue(self.bus.writes[i + 2][1][0] & 0x80)

    def test_angles_make_servo_pulses(self):
        step_us = 1e6 / self.pca.freq() / 4096
        for deg, us in ((0, 500), (90, 1500), (180, 2500), (999, 2500), (-5, 500)):
            self.pca.angle(3, deg)
            on, off = self.bus.channel(3)
            self.assertEqual(on, 0)
            self.assertAlmostEqual(off * step_us, us, delta=step_us)

    def test_duty_reaches_both_ends(self):
        self.pca.duty_u16(0, 0)
        self.assertEqual(self.bus.channel(0), (0, 4096))
        self.pca.duty_u16(0, 65535)
        self.assertEqual(self.bus.channel(0), (4096, 0))
        self.pca.duty_u16(0, 32768)
        self.assertEqual(self.bus.channel(0), (0, 2048))

    def test_a_named_servo(self):
        head = self.pca.servo(15, min_us=1000, max_us=2000)
        self.assertIsNone(head.angle())
        self.assertEqual(head.angle(200), 180)
        self.assertEqual(head.angle(), 180)
        head.detach()
        self.assertEqual(self.bus.channel(15), (0, 4096))

    def test_mistakes_say_what_is_wrong(self):
        with self.assertRaisesRegex(ValueError, "0 to 15"):
            self.pca.angle(16, 90)
        with self.assertRaisesRegex(OSError, "0x41"):
            pca9685.PCA9685(self.bus, address=0x41)


class TestMx1508(unittest.TestCase):
    def setUp(self):
        _PWM.log = []

    def test_direction_picks_the_input(self):
        self.assertEqual(mx1508.duties(100), (65535, 0))
        self.assertEqual(mx1508.duties(-100), (0, 65535))
        self.assertEqual(mx1508.duties(0), (0, 0))
        self.assertEqual(mx1508.duties(250), (65535, 0))

    def test_starts_stopped_and_drives_both_motors(self):
        robot = mx1508.MX1508(0, 1, 4, 5)
        self.assertEqual(dict(_PWM.log), {0: 0, 1: 0, 4: 0, 5: 0})
        robot.drive(100, -50)
        self.assertEqual(dict(_PWM.log), {0: 65535, 1: 0, 4: 0, 5: 32767})
        self.assertEqual(robot.right.speed(), -50)
        robot.brake()
        self.assertEqual(set(dict(_PWM.log).values()), {65535})
        robot.stop()
        self.assertEqual(set(dict(_PWM.log).values()), {0})

    def test_reversing_never_drives_both_inputs(self):
        motor = mx1508.Motor(_Pin(0), _Pin(1))
        for speed in (80, -80, 80):
            motor.speed(speed)
        now = {0: 0, 1: 0}
        for pin, duty in _PWM.log:
            now[pin] = duty
            self.assertFalse(now[0] and now[1])


if __name__ == "__main__":
    unittest.main()
