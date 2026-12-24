The virtual board is a MicroPython board that lives inside Snakie. Your code runs on it exactly as it would on a Pico, with no wires, no USB and nothing to break. A dashed blue **Virtual** badge shows whenever you're on it.

## When to use it

- **No kit, or not enough.** A whole class can work on it, and pupils move to real boards for the payoff.
- **The first ten minutes.** Get the code right before unpacking the kit.
- **An iPad, or a computer that blocks USB.** There the virtual board is the only choice, and Snakie says so.

## Choosing it

- Press **Run** with no board plugged in and choose **Use the virtual board**.
- Or pick **Use the Virtual Board** from the Device menu (desktop app), or **Virtual board** in the console's board list.
- **For a class:** add `board=virtual` to your class link, for example `app.snakie.org/?role=student&board=virtual`. Every Run goes to the virtual board with no question.
- **In a course:** put `board: virtual` in `course.yml`, for the whole course or one lesson. `board: any` lets the pupil choose.

Snakie never moves you onto the virtual board without asking. If a real board is plugged in, Run uses that first.

## Which board it acts like

It acts like the board picked in the board card (a Raspberry Pi Pico unless you choose another). The picture is that board, and its LED lights up where the real one is: `Pin("LED")` on any Pico, `Pin(25)` on a Pico. On boards with an RGB LED, like the XIAO RP2040 and Tiny 2350, the LED glows in the colour your code mixes, and the XIAO RP2040's NeoPixel shows the colour you `write()` to it (power it first with `Pin(11, Pin.OUT).value(1)`, just as on the real board).

## What it can do

- Run your program, show `print()` in the console, and take input at the REPL.
- `machine.Pin`, `PWM` (so an LED can fade), `ADC` (a gently changing practice reading), `time.sleep` at real speed.
- `neopixel.NeoPixel`, the same as on a real board, so colour code moves across unchanged.
- Light the board's LED and the pins you use in the board picture, and feed the instruments.
- Keep files you save to it until you stop a program that never ends (that restarts it).
- `math`, `random`, `json`, `struct`, `framebuf`, `asyncio` and the rest of the standard MicroPython library.

## What it can't do

- **Wi-Fi and Bluetooth.** There is no `network` or `bluetooth` module.
- **Real sensors and buses.** `I2C.scan()` finds nothing, and reads come back as zeros. Instruments wait until your program sends them a reading; Snakie never makes one up.
- **`rp2` (PIO) and threads.** `rp2` and `_thread` are not there.
- **Exact timing.** Loops without a sleep run at the computer's pace, and `Timer` callbacks don't fire.
- **Running out of memory** the way a real board does. The memory setting changes where the first big allocation fails, not a hard limit.

## Changing its memory

Press the **Virtual** badge and pick a **Starting memory**, from very tight (like an ESP8266) to roomy. Your choice is kept for next time. If the board is already running, press **Restart** to use it now, which clears the files on the virtual board.

## Moving to a real board

When the code works, press the **Virtual** badge and choose **Connect a real board**.
