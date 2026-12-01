# Instrument audit, round 1: web simulator

Snakie 0.93.5 (master at 653ef49), web build, fresh browser profile, simulated Pico 2 W, light (parchment) skin with a dark-skin spot check. 1 December 2026.

Each instrument was opened from the dock twice: once with nothing running, and once while a short program a maker would plausibly write was running (`import instruments as inst` plus the matching helper). Output instruments were also clicked (LED on, servo to 150°, motor throttle, buzzer key, SAM speak, gamepad hold, scans). Re-run this before each release: open each instrument from the catalogue with nothing running, then with a short program running, then press its controls.

Real Pico and real ESP32 columns are not done yet: they need Kev's bench.

| # | Instrument | Web simulator | Real Pico | Real ESP32 | Verdict | Notes |
|---|---|---|---|---|---|---|
| 1 | Oscilloscope | Pass | not yet | not yet | Works | Live trace from `inst.watch(scope=pwm)`. Good empty state with example code. |
| 2 | Multimeter | Pass | not yet | not yet | Works | Reads ADC26 live. MIN / MAX / AVG stay "—" while readings arrive. |
| 3 | Plotter | Pass | not yet | not yet | Works | `inst.plot(sine=…, cosine=…)` graphs at 20 Hz. |
| 4 | Data Logger | Bug | not yet | not yet | Fix first | Records the simulator's 12 demo channels (ch1, env, imu, dist…) as well as yours: 13 series for a one-series program. |
| 5 | Gamepad | Can't test | not yet | not yet | Needs a board | Panel works (Hold to drive → driving). The simulator never passes commands to the program. |
| 6 | Range | Pass | not yet | not yet | Works | `inst.distance()` drives the radar. |
| 7 | Potentiometer | Pass, hard to read | not yet | not yet | Fix first | Works. In the light skin the % readout and SRC picker are dark text on dark. |
| 8 | IMU | Pass, wrongly "in use" | not yet | not yet | Fix first | Works. Shows "in use" for the blink starter because the comment says "simulated" (contains "imu"). |
| 9 | Barometer | Pass | not yet | not yet | Works | `inst.env()` moves dial, thermometer and hygrometer. |
| 10 | LED | Can't test | not yet | not yet | Needs a board | Toggle works in the panel; nothing reaches the program. `inst.start()` has no LED handler, and the panel doesn't say your code must read `control.get("led")`. |
| 11 | Bench PSU | Not tested here | n/a | n/a | Needs Circuit Sim check | Only does anything in the Electronics circuit simulation. Opens fine in the dock but does nothing there. |
| 12 | Servo | Can't test, hard to read | not yet | not yet | Fix first | Light skin: Sweep, Min / Max / Pin and all readouts are unreadable. Commands don't reach the sim. |
| 13 | Motor | Can't test, hard to read | not yet | not yet | Fix first | Light skin: Stop / Brake / Standby and the % readouts are unreadable, and the buttons are greyed out in standby. `motor_command` exists in instruments.py but `inst.start()` never registers it, so a real board won't respond either. |
| 14 | Poses | Can't test | not yet | not yet | Needs a board | Needs servos bound in Board or Robot View first; the empty state says so. Text is faint in the light skin. |
| 15 | Button | Pass | not yet | not yet | Works | `inst.button("fire", …)` counts edges. The demo button "a" sits beside yours. |
| 16 | Buzzer | Can't test | not yet | not yet | Needs a board | Keys, sequencer and RTTTL work in the panel; nothing reaches the sim. "Program live" shows with no program running. |
| 17 | SAM | Fail | not yet | not yet | Fix first | Speak tries to install `github:kevinmcaleer/sam` and fails with a 404 on the web. Pin list shows ESP32-style pins (A5, D32, GP39) on a Pico 2 W. Speak is greyed out until connected. |
| 18 | Encoder | Pass | not yet | not yet | Works | Count, direction and RPM follow `inst.encoder()`. |
| 19 | Display | Pass | not yet | not yet | Works | `inst.screen([...])` shows text at 3 fps. "Program live" shows with no program running. |
| 20 | Font editor | Pass | n/a | n/a | Works | A tool. Export opens `myfont.py` in the editor. |
| 21 | Wi-Fi scan | Fail | not yet | not yet | Fix first | SCAN sits on "scanning…" forever, with or without a program running. |
| 22 | Bluetooth | Fail | not yet | not yet | Fix first | Same as Wi-Fi scan. |
| 23 | Turtle | Pass | not yet | not yet | Works | Draws a five-point star from `from turtle import forward, right`. |
| 24 | I²C detect | Partly | not yet | not yet | Fix first | Scan with no program works (0 devices on the sim). With a program running it hangs on "scanning…". SDA list shows GP22 four times; SCL list is empty. |

**Totals (simulator only): 10 work, 9 fix first, 5 need a board or the circuit sim.**

## Problems that cut across instruments

1. **The simulator ignores instrument commands.** `sendControl` is a no-op in the web sim (`src/renderer/src/web/web-device.ts:231`); the desktop sim stores the command but the running program never sees it. So LED, Servo, Motor, Buzzer, Gamepad, SAM and the scans do nothing on the simulated board, and a beginner pressing LED ON sees no LED.
2. **Demo data is everywhere and unlabelled** (#1363). `simulatedTelemetryFrame` (`src/shared/simulation.ts`) makes the Multimeter, Plotter, Range, Potentiometer, IMU, Barometer, Encoder and Button move before any program runs. It also leaks into the Data Logger and Button, and its READY heartbeat makes "Program live" show with no program and makes scans wait forever for a reply.
3. **Light skin: text inside the dark instruments uses the page's ink colour** (e.g. `.motorpanel__btn { color: var(--text) }`), so it is dark on dark in Servo, Motor, SAM, Potentiometer and Poses. The dark skin is fine. Likely from the flat pass (#1492).
4. **"In use" matches substrings** (`deriveInUse` in `instruments-registry.ts`): "simulated" lights IMU, "example" lights SAM, "right" lights Poses, "available" lights Bluetooth, `range(` lights Range. Every bundled example gets 2 to 6 false "in use" marks. Fix: whole-word matching, ignoring comments and strings.
5. **Greyed-out controls** in Motor (standby), SAM (until connected), I²C detect (until connected), Buzzer (empty melody), Wi-Fi / Bluetooth (while busy). Against the "never grey out" rule.
6. **Board pin lists are wrong** in SAM (ESP32-style names on a Pico 2 W) and I²C detect (duplicates, empty SCL).
