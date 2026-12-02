/**
 * "Show me how" guides for the hints Snakie will not rewrite on its own.
 *
 * Every rule says *what* to do. A rule with an automatic rewrite also shows
 * *how*, because its preview is a diff of the user's own file. A `hintOnly`
 * rule has no diff to show — the fix needs a decision only the author can make
 * (a name, where a buffer lives, which pins are wired) — so without this a
 * beginner was left with advice and no picture of what following it looks like.
 *
 * Each guide is a short plain-language recipe plus a small before/after pair the
 * hover's "Show me how" and the Problems panel open. Examples are deliberately
 * tiny and valid Python (`test/refactorGuides.test.ts` parses them), and every
 * `hintOnly` rule must have one, so a new hint can never ship as a dead end.
 */

/** How to follow one hint by hand. */
export interface RuleGuide {
  /** One to three sentences: the steps, in the user's terms. */
  how: string
  /** A small example of the smell. */
  before: string
  /** The same example, fixed. */
  after: string
}

export const RULE_GUIDES: Readonly<Record<string, RuleGuide>> = {
  'batch-file-writes': {
    how: 'Collect the lines in a list inside the loop, and write them to the file in one go every few hundred samples. Drop the flush() from the loop.',
    before: `log = open("wind.csv", "a")
for n in range(samples):
    log.write("%d\\n" % read())
    log.flush()
`,
    after: `log = open("wind.csv", "a")
rows = []
for n in range(samples):
    rows.append("%d\\n" % read())
    if len(rows) == 200:
        log.write("".join(rows))
        rows.clear()
log.write("".join(rows))
`
  },
  'bind-global-to-local': {
    how: 'Copy the global into a local variable with a clear name just before the loop, and use the local inside it. Skip this if an interrupt handler changes the global while the loop runs.',
    before: `def scan(samples):
    hits = 0
    for s in samples:
        if s > THRESHOLD:
            hits += 1
    return hits
`,
    after: `def scan(samples):
    limit = THRESHOLD
    hits = 0
    for s in samples:
        if s > limit:
            hits += 1
    return hits
`
  },
  'boolean-parameter-trap': {
    how: 'Split the function in two, one per value of the flag, and give each a name that says what it does. Then change each call to use the one it meant.',
    before: `def draw_status(display, battery, verbose=True):
    if verbose:
        display.text("battery {}%".format(battery), 0, 0)
    else:
        display.text("{}%".format(battery), 0, 0)

draw_status(oled, level, False)
`,
    after: `def draw_status(display, battery):
    display.text("battery {}%".format(battery), 0, 0)

def draw_status_compact(display, battery):
    display.text("{}%".format(battery), 0, 0)

draw_status_compact(oled, level)
`
  },
  'busy-wait': {
    how: 'Put a short sleep inside the loop so the board can rest between checks. If you are waiting for a pin, an interrupt with pin.irq() means you do not need the loop at all.',
    before: `while not ready:
    pass
`,
    after: `while not ready:
    time.sleep_ms(1)
`
  },
  'cache-lookup-in-loop': {
    how: 'Save the attribute chain in a local variable once, before the loop, and call the local inside the loop.',
    before: `while True:
    self.motor.duty_u16(left)
    self.motor.duty_u16(right)
`,
    after: `duty = self.motor.duty_u16
while True:
    duty(left)
    duty(right)
`
  },
  'cache-pin-object': {
    how: 'Create the Pin once, at the top of the file or in __init__, store it in a variable, and use that variable everywhere instead of calling Pin(...) again.',
    before: `def read_bumpers():
    left = Pin(14, Pin.IN, Pin.PULL_UP).value()
    front = Pin(14, Pin.IN, Pin.PULL_UP).value()
`,
    after: `bumper = Pin(14, Pin.IN, Pin.PULL_UP)

def read_bumpers():
    left = bumper.value()
    front = bumper.value()
`
  },
  'cross-compile-mpy': {
    how: 'Once this module has stopped changing, compile it on your computer with mpy-cross and copy the .mpy file to the board in place of the .py. Your import line stays the same.',
    before: `# robot_control.py on the board, compiled at every boot
import robot_control
`,
    after: `# robot_control.mpy on the board, made with: mpy-cross robot_control.py
import robot_control
`
  },
  'deep-nesting': {
    how: 'Move the innermost block into its own function with a name that says what it does, and call it from where the block was. Right-click the block and choose Refactor, Extract function to do the move.',
    before: `def log_run(readings, log):
    for reading in readings:
        if reading.valid:
            for sample in reading.samples:
                if sample > LIMIT:
                    log.write(sample)
`,
    after: `def record_overshoots(reading, log):
    for sample in reading.samples:
        if sample > LIMIT:
            log.write(sample)

def log_run(readings, log):
    for reading in readings:
        if reading.valid:
            record_overshoots(reading, log)
`
  },
  'duplicate-block': {
    how: 'Move the repeated lines into one function, pass in whatever differs between the copies, and call the function from each place.',
    before: `def start_left():
    pwm_a.freq(50)
    pwm_a.duty_u16(0)
    print("left ready")

def start_right():
    pwm_a.freq(50)
    pwm_a.duty_u16(0)
    print("right ready")
`,
    after: `def start(side):
    pwm_a.freq(50)
    pwm_a.duty_u16(0)
    print(side, "ready")

def start_left():
    start("left")

def start_right():
    start("right")
`
  },
  'except-pass': {
    how: 'Replace pass with something that leaves a trace: print the error and carry on, use raise to pass it up, or handle it (a default value, a retry, an error LED).',
    before: `try:
    imu.calibrate()
except:
    pass
`,
    after: `try:
    imu.calibrate()
except OSError as err:
    print("IMU not calibrated:", err)
`
  },
  'freeze-large-table': {
    how: 'If every value is between 0 and 255, write the table as a bytes literal. For bigger numbers use array.array. If it still does not fit, read it from a file when you need it.',
    before: `GAMMA = [0, 0, 1, 1, 2, 3, 4, 6, 8, 10]
`,
    after: `GAMMA = bytes([0, 0, 1, 1, 2, 3, 4, 6, 8, 10])
`
  },
  'gate-debug-print': {
    how: 'Add DEBUG = False near the top of the file and put each print in the loop under if DEBUG:. Set DEBUG to True when you want to see the prints again.',
    before: `while True:
    angle = read_angle()
    print("angle", angle)
    drive(angle * 4)
`,
    after: `DEBUG = False

while True:
    angle = read_angle()
    if DEBUG:
        print("angle", angle)
    drive(angle * 4)
`
  },
  'inline-assembler-hint': {
    how: 'Only if this function is still too slow: rewrite its loop with @micropython.asm_thumb (or your chip\'s assembler). It takes at most four whole-number arguments and only works on this kind of chip, so keep the viper version as a fallback.',
    before: `@micropython.viper
def add(a: int, b: int) -> int:
    return a + b
`,
    after: `@micropython.asm_thumb
def add(r0, r1):
    add(r0, r0, r1)
`
  },
  'integer-accumulator': {
    how: 'Start the total at 0 instead of 0.0, keep it in whole units (millivolts, ticks) while you add, and convert or divide once at the end.',
    before: `def average(samples):
    total = 0.0
    for _ in range(samples):
        total += read_u16()
    return total / samples
`,
    after: `def average(samples):
    total = 0
    for _ in range(samples):
        total += read_u16()
    return total // samples
`
  },
  'isr-allocation': {
    how: 'Make the handler only change numbers or write into a buffer made ahead of time. Do anything that builds a list, dict or string later, with micropython.schedule() or from your main loop.',
    before: `def on_tick(pin):
    events.append({"us": time.ticks_us()})
`,
    after: `ticks = 0

def on_tick(pin):
    global ticks
    ticks += 1
`
  },
  'large-module-table': {
    how: 'Store small numbers (0 to 255) as one bytes literal instead of a list, or move the table into a file and read the entry you need.',
    before: `SINE = [128, 139, 150, 161, 172, 182]
`,
    after: `SINE = bytes([128, 139, 150, 161, 172, 182])
`
  },
  'long-function': {
    how: 'Look for the blank lines or # comments that already split this function into steps. Move each step into its own named function and call them in order. Right-click a block and choose Refactor, Extract function.',
    before: `def run():
    # set up the pins
    ...
    # calibrate
    ...
    # drive
    ...
`,
    after: `def run():
    pins = setup_pins()
    calibrate(pins)
    drive_loop(pins)
`
  },
  'memoryview-slice': {
    how: 'Make a memoryview of the buffer once, next to where the buffer is made, and slice the view instead of the bytearray.',
    before: `rx = bytearray(128)
for _ in range(packets):
    header = rx[0:2]
`,
    after: `rx = bytearray(128)
view = memoryview(rx)
for _ in range(packets):
    header = view[0:2]
`
  },
  'name-the-register': {
    how: 'Give the address the name your chip\'s datasheet uses, as a const() at the top of the file, and use the name where the number was.',
    before: `machine.mem32[0xD000001C] = 1 << 25
`,
    after: `from micropython import const

SIO_GPIO_OUT_XOR = const(0xD000001C)
machine.mem32[SIO_GPIO_OUT_XOR] = 1 << 25
`
  },
  'pack-into-buffer': {
    how: 'Make one bytearray of the right size before the loop, and use struct.pack_into() to fill it each time instead of struct.pack().',
    before: `for i in range(n):
    link.write(struct.pack("<Hh", i, read()))
`,
    after: `frame = bytearray(4)
for i in range(n):
    struct.pack_into("<Hh", frame, 0, i, read())
    link.write(frame)
`
  },
  'parameter-object': {
    how: 'Group the parameters that always travel together into a small class with __slots__ (or a tuple), and pass one of those instead.',
    before: `def configure_drive(left_pin, right_pin, freq, min_duty, max_duty, deadband):
    ...

configure_drive(14, 15, 50, 1638, 8192, 40)
`,
    after: `class DriveConfig:
    __slots__ = ("left_pin", "right_pin", "freq", "min_duty", "max_duty", "deadband")

    def __init__(self, left_pin, right_pin, freq, min_duty, max_duty, deadband):
        self.left_pin = left_pin
        self.right_pin = right_pin
        self.freq = freq
        self.min_duty = min_duty
        self.max_duty = max_duty
        self.deadband = deadband

def configure_drive(config):
    ...

configure_drive(DriveConfig(14, 15, 50, 1638, 8192, 40))
`
  },
  'pio-bit-banged-protocol': {
    how: 'Check your board\'s pinout for a hardware SPI, I2C or UART on nearby pins, move the wires there, and use machine.SPI (or I2C, UART) to send the bytes.',
    before: `for i in range(8):
    data.value((byte >> (7 - i)) & 1)
    clock.value(1)
    clock.value(0)
`,
    after: `spi = machine.SPI(0, baudrate=1_000_000, sck=Pin(18), mosi=Pin(19))
spi.write(bytes([byte]))
`
  },
  'pio-encoder': {
    how: 'Count the encoder with a PIO state machine instead of Python code. Load a quadrature program into rp2.StateMachine and read the count from it whenever you need it.',
    before: `def on_edge(pin):
    global count
    count += 1

enc_a.irq(handler=on_edge)
`,
    after: `sm = rp2.StateMachine(0, quadrature, in_base=Pin(2))
sm.active(1)
count = sm.get()
`
  },
  'pio-neopixel': {
    how: 'Use the built-in neopixel module, which drives the LEDs with exact timing for you.',
    before: `for bit in range(24):
    data.value(1)
    sleep_us(1)
    data.value(0)
    sleep_us(1)
`,
    after: `import neopixel

np = neopixel.NeoPixel(data, 8)
np[0] = (32, 0, 0)
np.write()
`
  },
  'pio-program-too-long': {
    how: 'A PIO block only holds 32 instructions. Move the repeating pattern out into data the CPU feeds in with sm.put(), so the program itself is a short loop.',
    before: `@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def steps():
    set(pins, 1)
    nop()[31]
    set(pins, 0)
    nop()[31]
`,
    after: `@rp2.asm_pio(out_init=rp2.PIO.OUT_LOW)
def steps():
    wrap_target()
    pull(block)
    out(pins, 1)
    wrap()
`
  },
  'pio-pulse-measure': {
    how: 'Time the pulse with a PIO state machine running at a known clock, and read the result with sm.get(), so the interpreter\'s own delays are not in the number.',
    before: `while echo.value() == 0:
    start = time.ticks_us()
while echo.value() == 1:
    pass
end = time.ticks_us()
`,
    after: `sm = rp2.StateMachine(0, echo_timer, freq=1_000_000, in_base=echo)
sm.active(1)
cm = sm.get() / 58
`
  },
  'pio-pulse-train': {
    how: 'Let the hardware make the waveform. For a servo or a steady pulse, machine.PWM keeps it going with no code running.',
    before: `while True:
    servo.value(1)
    time.sleep_us(1500)
    servo.value(0)
    time.sleep_us(18500)
`,
    after: `pwm = machine.PWM(servo)
pwm.freq(50)
pwm.duty_ns(1_500_000)
`
  },
  'pio-state-machine-budget': {
    how: 'Combine state machines that run the same program: one program can drive several pins, so four servos can share one state machine instead of four.',
    before: `servo_a = rp2.StateMachine(3, pulse, set_base=Pin(10))
servo_b = rp2.StateMachine(4, pulse, set_base=Pin(11))
`,
    after: `servos = rp2.StateMachine(3, pulse2, set_base=Pin(10))
`
  },
  'ruff-owned-unused': {
    how: 'Delete the import or variable you are not using. The ruff row in Problems has a quick fix that does it for you.',
    before: `import time

def read(adc):
    raw = adc.read_u16()
    return adc.read_uv()
`,
    after: `def read(adc):
    return adc.read_uv()
`
  },
  'stateless-class': {
    how: 'Turn the one method into a plain function at the top of the file (drop self), and call it directly instead of making an object first.',
    before: `class Debouncer:
    def settled(self, pin, samples):
        ...

reading = Debouncer().settled(button, 5)
`,
    after: `def settled(pin, samples):
    ...

reading = settled(button, 5)
`
  },
  'timer-callback-allocation': {
    how: 'Make the buffer once, outside the callback, and have the callback only write numbers into it. Build lists or strings later, in your main loop.',
    before: `def sample(timer):
    log.append([time.ticks_ms(), battery.read_u16()])
`,
    after: `samples = bytearray(64)
index = 0

def sample(timer):
    global index
    samples[index] = battery.read_u16() >> 8
    index = (index + 1) % len(samples)
`
  },
  'unbounded-log': {
    how: 'Keep only the latest readings: remove the oldest when the list gets too long, or write a fixed-size buffer in a ring.',
    before: `samples = []
while True:
    samples.append(sensor.read_u16())
`,
    after: `samples = []
while True:
    samples.append(sensor.read_u16())
    if len(samples) > 100:
        samples.pop(0)
`
  },
  'use-array-not-list': {
    how: 'Import array and wrap the list in array("B", ...) for 0 to 255, array("h", ...) for small signed numbers, or array("i", ...) for bigger ones.',
    before: `GAMMA = [0, 1, 2, 4, 7, 11, 17, 25]
`,
    after: `from array import array

GAMMA = array("B", [0, 1, 2, 4, 7, 11, 17, 25])
`
  },
  'viper-overflow-warning': {
    how: 'Viper whole numbers wrap round silently when they get too big. Keep totals small (average as you go, or mask with & 0xFFFF), or do this sum without @micropython.viper.',
    before: `@micropython.viper
def total(buf, count: int) -> int:
    t = 0
    for i in range(count):
        t += int(buf[i])
    return t
`,
    after: `def total(buf, count):
    t = 0
    for i in range(count):
        t += buf[i]
    return t
`
  },
  'viper-pointer-buffer': {
    how: 'Add @micropython.viper, take the buffer as an argument, and read and write it through ptr8(buffer) inside the loop.',
    before: `def brighten(frame, step):
    for i in range(64):
        frame[i] += step
`,
    after: `@micropython.viper
def brighten(frame, step: int):
    buf = ptr8(frame)
    for i in range(64):
        buf[i] = buf[i] + step
`
  }
}

/** The guide for a rule, when it has one. */
export function guideFor(ruleId: string): RuleGuide | undefined {
  return RULE_GUIDES[ruleId]
}
