"""Feetech STS / SCS serial bus servos (STS3215 and friends) for MicroPython.

Talks to the servos through a half-duplex bus adapter such as the Waveshare
Bus Servo Adapter (A) (jumper on A, UART). Wire the board's TX to the
adapter's RX, RX to TX, and GND to GND. The servos default to ID 1 at
1,000,000 baud.

    from machine import UART, Pin
    from sts_servo import ServoBus, STS3215

    bus = ServoBus(UART(0, tx=Pin(0), rx=Pin(1)))   # sets 1 Mbps for you
    print(bus.scan())              # IDs that answer, e.g. [1]

    servo = STS3215(bus, 1)
    servo.ping()                   # True when it answers
    servo.move_to(2048)            # centre (0-4095 is one turn)
    print(servo.position())

    bus.set_id(1, 7)               # give the servo on ID 1 the new ID 7

Set IDs with ONE servo on the bus: every servo ships as ID 1, so two new
servos would both answer to it. `STS3215(uart, id)` also works with a plain
UART: it makes the bus for you.

Speaks the same protocol as Feetech's SCServo SDK (scservo_sdk, which runs on
a computer, not a board). STS registers are little-endian; SCS-series servos
(SCS0009, SCS15) are big-endian: pass `big_endian=True` to ServoBus.

MIT licence. Part of Snakie (https://snakie.org).
"""

import time

try:
    from micropython import const
except ImportError:  # CPython, for tests
    def const(x):
        return x

__version__ = "1.0.0"

BROADCAST = const(0xFE)

# Instructions
PING = const(0x01)
READ = const(0x02)
WRITE = const(0x03)
REG_WRITE = const(0x04)
ACTION = const(0x05)
SYNC_WRITE = const(0x83)

# STS (SMS_STS) control table
ADDR_ID = const(5)
ADDR_BAUD = const(6)
ADDR_MIN_ANGLE = const(9)
ADDR_MAX_ANGLE = const(11)
ADDR_OFFSET = const(31)
ADDR_MODE = const(33)
ADDR_TORQUE = const(40)
ADDR_ACC = const(41)
ADDR_GOAL_POSITION = const(42)
ADDR_GOAL_TIME = const(44)
ADDR_GOAL_SPEED = const(46)
ADDR_LOCK = const(55)
ADDR_POSITION = const(56)
ADDR_SPEED = const(58)
ADDR_LOAD = const(60)
ADDR_VOLTAGE = const(62)
ADDR_TEMPERATURE = const(63)
ADDR_MOVING = const(66)
ADDR_CURRENT = const(69)

# Status error bits
_ERRORS = (
    (0x01, "voltage"),
    (0x02, "angle sensor"),
    (0x04, "overheat"),
    (0x08, "overcurrent"),
    (0x20, "overload"),
)

# Baud-rate register values
BAUD_RATES = {
    1000000: 0,
    500000: 1,
    250000: 2,
    128000: 3,
    115200: 4,
    76800: 5,
    57600: 6,
    38400: 7,
}


class ServoError(Exception):
    """A servo didn't answer, or answered with a bad packet."""


def _checksum(body):
    return (~sum(body)) & 0xFF


def _signed(value, sign_bit):
    """Feetech sign-magnitude -> int (bit 15 for position/speed, bit 10 for load)."""
    if value & (1 << sign_bit):
        return -(value & ((1 << sign_bit) - 1))
    return value


def _unsigned(value, sign_bit):
    """int -> Feetech sign-magnitude."""
    if value < 0:
        return ((-value) & ((1 << sign_bit) - 1)) | (1 << sign_bit)
    return value & ((1 << sign_bit) - 1)


def _ticks_ms():
    try:
        return time.ticks_ms()
    except AttributeError:  # CPython
        return int(time.monotonic() * 1000)


def _ticks_diff(a, b):
    try:
        return time.ticks_diff(a, b)
    except AttributeError:
        return a - b


def _sleep_ms(ms):
    try:
        time.sleep_ms(ms)
    except AttributeError:
        time.sleep(ms / 1000)


class ServoBus:
    """One serial bus of Feetech servos.

    uart:       a machine.UART, or a UART number (then pass tx= and rx=).
    baudrate:   the servos' baud rate (STS3215 default 1,000,000). The UART is
                switched to it; pass None to leave the UART as it is.
    timeout_ms: how long to wait for an answer.
    report:     tell Snakie where each servo is sent, so the robot in Build
                moves with your code (one short line per move, hidden from the
                console). Pass False to switch it off.
    """

    def __init__(self, uart, baudrate=1000000, tx=None, rx=None, timeout_ms=20, big_endian=False, report=True):
        if isinstance(uart, int):
            from machine import UART, Pin

            kw = {"baudrate": baudrate or 1000000}
            if tx is not None:
                kw["tx"] = Pin(tx) if isinstance(tx, int) else tx
            if rx is not None:
                kw["rx"] = Pin(rx) if isinstance(rx, int) else rx
            uart = UART(uart, **kw)
        elif baudrate:
            try:
                uart.init(baudrate=baudrate)
            except Exception:
                pass  # a stand-in UART (tests) or a port that can't change
        self.uart = uart
        self.timeout_ms = timeout_ms
        self.big_endian = big_endian
        self.report = report
        self._told = {}

    def _tell(self, servo_id, position, steps=4096):
        """Report a move to Snakie: SNK SERVO bus<id> <degrees>. Only when the
        whole degree changes, so a tight loop doesn't flood the serial line."""
        if not self.report:
            return
        deg = round(position * 360 / steps)
        if self._told.get(servo_id) != deg:
            self._told[servo_id] = deg
            print("SNK SERVO bus%d %d" % (servo_id, deg))

    # --- packets -------------------------------------------------------------

    def _drain(self):
        try:
            while self.uart.any():
                self.uart.read()
        except AttributeError:
            pass

    def _send(self, servo_id, instruction, params=b""):
        body = bytes((servo_id, len(params) + 2, instruction)) + bytes(params)
        packet = b"\xff\xff" + body + bytes((_checksum(body),))
        self._drain()
        self.uart.write(packet)
        try:
            self.uart.flush()
        except AttributeError:
            pass
        return packet

    def _read(self, n, deadline):
        buf = b""
        while len(buf) < n:
            chunk = self.uart.read(n - len(buf))
            if chunk:
                buf += chunk
            elif _ticks_diff(deadline, _ticks_ms()) <= 0:
                break
        return buf

    def _receive(self, servo_id, sent):
        """Read one status packet from servo_id: (error, params). Skips an echo
        of our own packet, which some adapters send back."""
        deadline = _ticks_ms() + self.timeout_ms
        while True:
            # Find the FF FF header.
            got = 0
            while got < 2:
                b = self._read(1, deadline)
                if not b:
                    raise ServoError("No answer from servo %d" % servo_id)
                got = got + 1 if b[0] == 0xFF else 0
            head = self._read(2, deadline)
            # A third 0xFF is padding: shift along.
            while len(head) == 2 and head[0] == 0xFF:
                head = head[1:] + self._read(1, deadline)
            if len(head) < 2:
                raise ServoError("No answer from servo %d" % servo_id)
            sid, length = head[0], head[1]
            rest = self._read(length, deadline)
            if len(rest) < length or length < 2:
                raise ServoError("Short answer from servo %d" % servo_id)
            packet = b"\xff\xff" + head + rest
            if packet == sent:
                continue  # our own echo
            if _checksum(head + rest[:-1]) != rest[-1]:
                raise ServoError("Bad checksum from servo %d" % servo_id)
            if servo_id != BROADCAST and sid != servo_id:
                continue  # someone else's answer
            return sid, rest[0], rest[1:-1]

    def transact(self, servo_id, instruction, params=b""):
        """Send one instruction and return (id, error_bits, params) from the answer."""
        sent = self._send(servo_id, instruction, params)
        return self._receive(servo_id, sent)

    # --- registers -----------------------------------------------------------

    def _word(self, lo_hi):
        if self.big_endian:
            return (lo_hi[0] << 8) | lo_hi[1]
        return lo_hi[0] | (lo_hi[1] << 8)

    def _bytes(self, value):
        value &= 0xFFFF
        if self.big_endian:
            return bytes((value >> 8, value & 0xFF))
        return bytes((value & 0xFF, value >> 8))

    def read(self, servo_id, address, length):
        """Read `length` bytes from a servo's control table."""
        _, err, data = self.transact(servo_id, READ, bytes((address, length)))
        if len(data) != length:
            raise ServoError("Servo %d sent %d bytes, not %d" % (servo_id, len(data), length))
        self.last_error = err
        return data

    def read_byte(self, servo_id, address):
        return self.read(servo_id, address, 1)[0]

    def read_word(self, servo_id, address):
        return self._word(self.read(servo_id, address, 2))

    def write(self, servo_id, address, data, wait=True):
        """Write bytes to a servo's control table. Broadcast writes get no answer."""
        params = bytes((address,)) + bytes(data)
        if servo_id == BROADCAST or not wait:
            self._send(servo_id, WRITE, params)
            return 0
        _, err, _ = self.transact(servo_id, WRITE, params)
        self.last_error = err
        return err

    def write_byte(self, servo_id, address, value):
        return self.write(servo_id, address, bytes((value & 0xFF,)))

    def write_word(self, servo_id, address, value):
        return self.write(servo_id, address, self._bytes(value))

    # --- whole-bus jobs --------------------------------------------------------

    def ping(self, servo_id):
        """True when the servo with this ID answers."""
        try:
            self.transact(servo_id, PING)
            return True
        except ServoError:
            return False

    def find_one(self):
        """The ID of the one servo on the bus (broadcast ping), or None.
        Only meaningful with a single servo connected."""
        try:
            sid, _, _ = self.transact(BROADCAST, PING)
            return sid
        except ServoError:
            return None

    def scan(self, ids=range(0, 254)):
        """The IDs that answer a ping, in order. Checks 0-253 by default
        (about a second at 1 Mbps)."""
        return [i for i in ids if self.ping(i)]

    def set_id(self, old_id, new_id):
        """Give the servo on old_id the ID new_id (0-253), saved in its EEPROM.

        Connect only the servo you're changing. Raises ServoError if no servo
        answers on old_id or another servo already uses new_id.
        """
        if not 0 <= new_id <= 253:
            raise ValueError("A servo ID is 0 to 253, not %d" % new_id)
        if old_id == new_id:
            return
        if not self.ping(old_id):
            raise ServoError("No servo answers on ID %d. Check the wiring, power and baud rate, or try bus.scan()" % old_id)
        if self.ping(new_id):
            raise ServoError("ID %d is already taken. Connect only the servo you're changing" % new_id)
        self.write_byte(old_id, ADDR_LOCK, 0)  # unlock the EEPROM
        # The servo may answer this write from either ID, so don't wait for it.
        self.write(old_id, ADDR_ID, bytes((new_id,)), wait=False)
        _sleep_ms(20)
        self._drain()
        self.write_byte(new_id, ADDR_LOCK, 1)  # lock it again, so it sticks
        if not self.ping(new_id):
            raise ServoError("The servo didn't answer on its new ID %d" % new_id)

    def set_baudrate(self, servo_id, baudrate):
        """Change a servo's baud rate (saved). Switch the UART to match after."""
        if baudrate not in BAUD_RATES:
            raise ValueError("Use one of %s" % sorted(BAUD_RATES))
        self.write_byte(servo_id, ADDR_LOCK, 0)
        self.write(servo_id, ADDR_BAUD, bytes((BAUD_RATES[baudrate],)), wait=False)
        _sleep_ms(20)
        self._drain()

    def sync_move(self, targets, speed=1500, acc=50):
        """Move several servos at once: targets = {id: position, ...}."""
        params = bytearray((ADDR_ACC, 7))
        for sid, pos in targets.items():
            params.append(sid)
            params.append(acc & 0xFF)
            params += self._bytes(_unsigned(int(pos), 15))
            params += self._bytes(0)
            params += self._bytes(_unsigned(int(speed), 15))
        self._send(BROADCAST, SYNC_WRITE, params)
        for sid, pos in targets.items():
            self._tell(sid, int(pos))


class STS3215:
    """One STS-series servo (STS3215, ST3215, STS3032, ...).

    bus: a ServoBus, or a machine.UART (a ServoBus is made for you at 1 Mbps).
    """

    STEPS = 4096  # one turn

    def __init__(self, bus, servo_id=1):
        if not isinstance(bus, ServoBus):
            bus = ServoBus(bus)
        self.bus = bus
        self.id = servo_id

    def __repr__(self):
        return "<STS3215 id=%d>" % self.id

    def ping(self):
        """True when this servo answers."""
        return self.bus.ping(self.id)

    def position(self):
        """Where the servo is: 0-4095 steps (2048 is the centre)."""
        return _signed(self.bus.read_word(self.id, ADDR_POSITION), 15)

    def angle(self):
        """Where the servo is, in degrees (0-360, 180 at the centre)."""
        return self.position() * 360 / self.STEPS

    def move_to(self, position, speed=1500, acc=50, wait=False):
        """Go to a position, 0-4095. speed in steps/s (0 = fastest),
        acc 0-254 (0 = no ramp). wait=True blocks until it stops."""
        data = bytes((acc & 0xFF,)) + self.bus._bytes(_unsigned(int(position), 15)) + self.bus._bytes(0) + self.bus._bytes(_unsigned(int(speed), 15))
        self.bus.write(self.id, ADDR_ACC, data)
        self.bus._tell(self.id, int(position), self.STEPS)
        if wait:
            self.wait()

    def move_to_angle(self, degrees, speed=1500, acc=50, wait=False):
        self.move_to(round(degrees * self.STEPS / 360), speed, acc, wait)

    def moving(self):
        return self.bus.read_byte(self.id, ADDR_MOVING) != 0

    def wait(self, timeout_ms=5000):
        """Block until the servo stops (or timeout_ms passes)."""
        start = _ticks_ms()
        _sleep_ms(20)
        while self.moving() and _ticks_diff(_ticks_ms(), start) < timeout_ms:
            _sleep_ms(10)

    def speed(self):
        """Current speed, steps/s (negative is the other way)."""
        return _signed(self.bus.read_word(self.id, ADDR_SPEED), 15)

    def load(self):
        """Current load, -1000 to 1000 (0.1% of max torque)."""
        return _signed(self.bus.read_word(self.id, ADDR_LOAD), 10)

    def voltage(self):
        """Supply voltage in volts."""
        return self.bus.read_byte(self.id, ADDR_VOLTAGE) / 10

    def temperature(self):
        """Temperature in °C."""
        return self.bus.read_byte(self.id, ADDR_TEMPERATURE)

    def current(self):
        """Current draw in mA (6.5 mA per step)."""
        return _signed(self.bus.read_word(self.id, ADDR_CURRENT), 15) * 6.5

    def torque(self, on=True):
        """Hold position (True) or go limp so you can turn it by hand (False)."""
        self.bus.write_byte(self.id, ADDR_TORQUE, 1 if on else 0)

    def set_id(self, new_id):
        """Give this servo a new ID (connect only this servo)."""
        self.bus.set_id(self.id, new_id)
        self.id = new_id

    def errors(self):
        """Plain names for the error bits in the servo's last answer."""
        err = getattr(self.bus, "last_error", 0)
        return [name for bit, name in _ERRORS if err & bit]


# Feetech's SDK name, so code written against it reads naturally here too.
SMS_STS = STS3215
