"""Unit tests for the bundled Feetech bus servo driver
``examples/parts/snakie-standard/sts3215-bus-servo/sts_servo.py``.

The driver is MicroPython, but the protocol is plain Python, so it runs under
CPython against a fake UART that plays the servos' side of the bus: a control
table per servo, real Feetech packets and checksums, and an optional echo of
every sent byte (what a half-duplex adapter without echo cancelling does).

Run from the repo root::

    PYTHONPATH=python python3 -m unittest discover -s python/tests
"""

import importlib.util
import os
import sys
import unittest

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
_DRIVER = os.path.join(
    _REPO_ROOT, "examples", "parts", "snakie-standard", "sts3215-bus-servo", "sts_servo.py"
)


def _load():
    # No __pycache__ beside the driver: the part folder ships as-is.
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location("sts_servo_under_test", _DRIVER)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


sts = _load()


def _chk(body):
    return (~sum(body)) & 0xFF


class FakeServo:
    def __init__(self, sid):
        self.table = bytearray(80)
        self.table[5] = sid
        self.table[55] = 1  # locked
        self.table[56:58] = (2048).to_bytes(2, "little")
        self.table[62] = 74  # 7.4 V
        self.table[63] = 31
        self.saved_id = sid

    @property
    def id(self):
        return self.table[5]


class FakeBus:
    """A UART whose far end is a set of STS servos."""

    def __init__(self, ids=(1,), echo=False):
        self.servos = [FakeServo(i) for i in ids]
        self.echo = echo
        self.rx = bytearray()
        self.baud = None
        self.writes = []

    def init(self, baudrate=None, **_):
        self.baud = baudrate

    def any(self):
        return len(self.rx)

    def read(self, n=None):
        if not self.rx:
            return None
        n = len(self.rx) if n is None else n
        out, self.rx = bytes(self.rx[:n]), self.rx[n:]
        return out

    def flush(self):
        pass

    def write(self, packet):
        packet = bytes(packet)
        self.writes.append(packet)
        if self.echo:
            self.rx += packet
        assert packet[:2] == b"\xff\xff"
        sid, length, instr = packet[2], packet[3], packet[4]
        params = packet[5 : 5 + length - 2]
        assert packet[-1] == _chk(packet[2:-1]), "bad checksum from driver"
        for servo in list(self.servos):
            if sid not in (servo.id, 0xFE):
                continue
            reply_id = servo.id
            answer = b""
            if instr == 0x02:  # READ
                addr, n = params
                answer = bytes(servo.table[addr : addr + n])
            elif instr == 0x03:  # WRITE
                addr = params[0]
                data = params[1:]
                servo.table[addr : addr + len(data)] = data
                if addr == 55 and data[0] == 1:
                    servo.saved_id = servo.id
            elif instr == 0x83:  # SYNC WRITE
                addr, per = params[0], params[1]
                body = params[2:]
                for i in range(0, len(body), per + 1):
                    if body[i] == servo.id:
                        servo.table[addr : addr + per] = body[i + 1 : i + 1 + per]
                continue
            if sid == 0xFE and instr != 0x01:
                continue  # broadcast writes get no answer
            body = bytes((reply_id, len(answer) + 2, 0)) + answer
            self.rx += b"\xff\xff" + body + bytes((_chk(body),))


class StsServoTest(unittest.TestCase):
    def test_bus_sets_one_megabaud(self):
        uart = FakeBus()
        sts.ServoBus(uart)
        self.assertEqual(uart.baud, 1000000)

    def test_ping_found_and_missing(self):
        bus = sts.ServoBus(FakeBus(ids=(1,)), timeout_ms=5)
        self.assertTrue(bus.ping(1))
        self.assertFalse(bus.ping(2))

    def test_kevs_pattern_plain_uart(self):
        # STS3215(uart, id) with a plain UART, as in the openduck ID finder.
        uart = FakeBus(ids=(3,))
        self.assertTrue(sts.STS3215(uart, 3).ping())
        self.assertFalse(sts.STS3215(uart, 4).ping())

    def test_scan_and_find_one(self):
        bus = sts.ServoBus(FakeBus(ids=(1, 7, 12)), timeout_ms=2)
        self.assertEqual(bus.scan(range(0, 20)), [1, 7, 12])
        lone = sts.ServoBus(FakeBus(ids=(9,)), timeout_ms=2)
        self.assertEqual(lone.find_one(), 9)

    def test_read_and_write_position(self):
        uart = FakeBus()
        servo = sts.STS3215(sts.ServoBus(uart), 1)
        self.assertEqual(servo.position(), 2048)
        servo.move_to(1000, speed=500, acc=20)
        table = uart.servos[0].table
        self.assertEqual(table[41], 20)
        self.assertEqual(int.from_bytes(table[42:44], "little"), 1000)
        self.assertEqual(int.from_bytes(table[46:48], "little"), 500)
        table[56:58] = (1000).to_bytes(2, "little")
        self.assertEqual(servo.position(), 1000)
        self.assertAlmostEqual(servo.angle(), 1000 * 360 / 4096)

    def test_negative_values_are_sign_magnitude(self):
        uart = FakeBus()
        servo = sts.STS3215(uart, 1)
        uart.servos[0].table[58:60] = (0x8000 | 300).to_bytes(2, "little")
        self.assertEqual(servo.speed(), -300)
        uart.servos[0].table[60:62] = (0x400 | 50).to_bytes(2, "little")
        self.assertEqual(servo.load(), -50)

    def test_readings(self):
        servo = sts.STS3215(FakeBus(), 1)
        self.assertAlmostEqual(servo.voltage(), 7.4)
        self.assertEqual(servo.temperature(), 31)

    def test_set_id_moves_and_locks(self):
        uart = FakeBus(ids=(1,))
        bus = sts.ServoBus(uart, timeout_ms=5)
        bus.set_id(1, 7)
        self.assertEqual(uart.servos[0].id, 7)
        self.assertEqual(uart.servos[0].table[55], 1)  # locked again
        self.assertEqual(uart.servos[0].saved_id, 7)
        self.assertTrue(bus.ping(7))
        self.assertFalse(bus.ping(1))

    def test_servo_set_id_follows(self):
        servo = sts.STS3215(sts.ServoBus(FakeBus(ids=(1,)), timeout_ms=5), 1)
        servo.set_id(5)
        self.assertEqual(servo.id, 5)
        self.assertTrue(servo.ping())

    def test_set_id_refuses_taken_or_missing(self):
        bus = sts.ServoBus(FakeBus(ids=(1, 2)), timeout_ms=5)
        with self.assertRaises(sts.ServoError):
            bus.set_id(1, 2)
        with self.assertRaises(sts.ServoError):
            bus.set_id(9, 3)
        with self.assertRaises(ValueError):
            bus.set_id(1, 254)

    def test_echoing_adapter(self):
        uart = FakeBus(ids=(1,), echo=True)
        bus = sts.ServoBus(uart, timeout_ms=5)
        self.assertTrue(bus.ping(1))
        self.assertEqual(sts.STS3215(bus, 1).position(), 2048)
        bus.set_id(1, 4)
        self.assertTrue(bus.ping(4))

    def test_moves_are_reported_to_snakie(self):
        import contextlib
        import io

        uart = FakeBus(ids=(1, 2))
        bus = sts.ServoBus(uart)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            sts.STS3215(bus, 1).move_to(2048)
            sts.STS3215(bus, 1).move_to(2049)  # same whole degree: said once
            sts.STS3215(bus, 2).move_to_angle(90)
            bus.sync_move({1: 1024, 2: 3072})
        self.assertEqual(
            out.getvalue().splitlines(),
            ["SNK SERVO bus1 180", "SNK SERVO bus2 90", "SNK SERVO bus1 90", "SNK SERVO bus2 270"],
        )

    def test_reporting_can_be_switched_off(self):
        import contextlib
        import io

        bus = sts.ServoBus(FakeBus(), report=False)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            sts.STS3215(bus, 1).move_to(1000)
        self.assertEqual(out.getvalue(), "")

    def test_sync_move(self):
        uart = FakeBus(ids=(1, 2))
        bus = sts.ServoBus(uart)
        bus.sync_move({1: 100, 2: 3000}, speed=800, acc=10)
        t1, t2 = uart.servos[0].table, uart.servos[1].table
        self.assertEqual(int.from_bytes(t1[42:44], "little"), 100)
        self.assertEqual(int.from_bytes(t2[42:44], "little"), 3000)
        self.assertEqual(int.from_bytes(t2[46:48], "little"), 800)

    def test_packet_bytes_match_feetech(self):
        # Ping ID 1 is FF FF 01 02 01 FB in Feetech's manual.
        uart = FakeBus()
        sts.ServoBus(uart).ping(1)
        self.assertEqual(uart.writes[0], bytes.fromhex("ffff010201fb"))


if __name__ == "__main__":
    unittest.main()
