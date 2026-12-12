# Feetech STS3215 Bus Servo

A smart servo on a shared serial bus. Each servo has an ID, a 12-bit magnetic
encoder (360°), and reports its position, speed, load, voltage and temperature.
The Open Duck Mini uses 14 of the **7.4 V** version (the 12 V version is a
different part).

## Wiring

Each servo has two identical 3-pin ports, so servos daisy-chain. Connect one
port to a bus adapter and chain the rest.

| Servo pin | Connect to |
|-----------|-----------|
| D (data) | the adapter's D (half-duplex TTL serial) |
| V | servo supply, 6–8.4 V (a 2S Li-ion pack) |
| G | GND, shared with the controller |

**Pin order.** With the horn up and the ports facing you (the connector's
notched side at the bottom), each port reads **D, V, G** from left to right.
V is always the middle pin. Feetech's spec numbers them from the other end
(pin 1 GND, pin 2 VCC, pin 3 signal) and Waveshare's adapter schematic from
this end (pin 1 DATA), but the wiring is the same. The cable is straight
through, so the order matches the D V G silk on the Waveshare adapter. Check
with a meter before powering a new build: the G pin has continuity to the
supply's minus on a working chain.

Don't connect D straight to a microcontroller TX/RX pair. The bus is
half-duplex, so it needs an adapter such as the Waveshare Bus Servo Adapter.

## MicroPython (on a Pico or other board)

Snakie puts the `sts_servo` library on the board for you (Libraries chip, or
**Install** on the import error). Wire the board to a Waveshare Bus Servo
Adapter (A) with its jumper on **A**: board TX to adapter RX, RX to TX, GND to
GND.

```python
from machine import UART, Pin
from sts_servo import ServoBus, STS3215

bus = ServoBus(UART(0, tx=Pin(0), rx=Pin(1)))   # 1 Mbps, the servo default
print(bus.scan())             # IDs that answer, e.g. [1]

servo = STS3215(bus, 1)
servo.move_to(2048)           # centre; 0-4095 is one turn
print(servo.position())
```

### Set a servo's ID

Every servo ships as ID 1, so connect **one servo at a time** and give each
its own ID before chaining them:

```python
print(bus.find_one())         # the ID of the one servo on the bus
bus.set_id(1, 7)              # ID 1 becomes ID 7, saved in the servo
```

`set_id` refuses an ID another servo already answers on, and the servo keeps
its new ID after power off.

Also there: `servo.ping()`, `angle()`, `move_to_angle()`, `speed()`,
`load()`, `voltage()`, `temperature()`, `torque(False)` to go limp, and
`bus.sync_move({1: 1000, 2: 3000})` to move several servos together.

## Python on a computer

With the adapter's jumper on **B** and USB-C to a Raspberry Pi or PC, use
Feetech's `scservo_sdk` (`pip install feetech-servo-sdk`). It doesn't run on
a board: use `sts_servo` there.

```python
from scservo_sdk import PortHandler, sms_sts

port = PortHandler('/dev/ttyACM0')
port.openPort(); port.setBaudRate(1_000_000)
servo = sms_sts(port)
servo.WritePosEx(1, 2048, 1500, 50)   # id 1 to centre, speed, accel
print(servo.ReadPos(1))
```

## Links

- [Waveshare ST3215 wiki (SDK, manual)](https://www.waveshare.com/wiki/ST3215_Servo)
- [Feetech STS3215 spec (pin definition, section 6-7)](https://core-electronics.com.au/attachments/uploads/sts3215-smart-servo-datasheet-translated.pdf)
- [Bus Servo Adapter (A) schematic](https://files.waveshare.com/wiki/Bus-Servo-Adapter-(A)/Bus%20Servo%20Adapter%20(A)-Sch.pdf)
- [Open Duck Mini](https://github.com/apirrone/Open_Duck_Mini)
