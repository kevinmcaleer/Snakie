- **Virtual board as a first-class choice (#1400, epic #1396).** A
  `device.useVirtual` menu command ("Use the Virtual Board" in the Device
  menu; the command palette, #1460, will pick it up from the command table)
  and a `snakie:virtual-board` action link
  (also on the teacher Welcome page) switch to the virtual board, leaving a
  real board if one is connected. Courses and lessons take `board: virtual |
  any` in `course.yml` (course-level default, lesson override, kept through the
  course builder); a `virtual` lesson makes the virtual board the session's
  choice so Run doesn't ask. New Help article `gs-virtual-board` lists what the
  virtual board can and can't do, linked from the Virtual badge popover.
- **Onboard RGB LEDs light live (#1399).** `OnboardLed.activeLow`; the XIAO
  RP2040 and Tiny 2350 RGB LEDs are active low and glow in the mixed colour in
  the mini board view (`liveRgbLeds`). `Pin("GP25")` now counts as the Pico's
  LED alongside `Pin("LED")` and `Pin(25)`.
- **`neopixel` on the virtual board.** The simulator installs a `neopixel`
  module beside `machine` (same API and GRB buffer as MicroPython's built-in
  one); `write()` reports changed pixels as a new `x` pin event
  (`<pin>#<index>`, 0xRRGGBB), and the XIAO RP2040's onboard NeoPixel lights
  in the mini board view once its power pin (GPIO 11) is high.
