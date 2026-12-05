/**
 * INSTRUMENT REGISTRY (#119) — the single source of truth for the dock's
 * instrument set.
 * =============================================================================
 *
 * The instrument dock is going from 3 to ~13+ instruments, so every surface that
 * needs to know "what instruments exist" (the dock header toggle rows, the
 * "Add instrument" palette, the placeholder window factory, the per-id visibility
 * map) reads from THIS one list instead of duplicating the catalogue. Adding a
 * new instrument is a one-line change here; the dock, the palette and the
 * placeholder all pick it up.
 *
 * Two **kinds** of instrument live in the dock:
 *
 *   - `kind: 'pin'`   — opened PER PIN from the board-view node launchers (one
 *     Oscilloscope per PWM pin, one Multimeter per ADC pin). These keep their
 *     existing `OpenInstrument`/`useInstruments` machinery untouched (#101/#102);
 *     the registry only describes their toggle/accent so the header can render a
 *     SCOPE/METER button consistently with the rest.
 *   - `kind: 'singleton'` — exactly one instance, toggled on/off (the Plotter
 *     #103 today, plus the new #110–#121 placeholder instruments). Visibility is a
 *     simple per-id boolean; the body is rendered once through the shared
 *     `InstrumentWindow` chrome.
 *
 * The accents / active-border alphas come from the Board View handoff (the
 * per-instrument accent + the border at ~.45–.5 alpha). Icons are inline SVG path
 * data drawn at 24×24 (the toggle row + palette render them at 12–16px).
 *
 * Kept React/DOM-free (icons are plain path strings, not JSX) so the grouping +
 * in-use + palette-filter logic below can be unit-tested in a plain node
 * environment — mirrors `parse-pins.ts`, `instrument-host.ts`, etc.
 */

import { parsePins, type PinType } from './parse-pins'
import { instrumentsHelperCalls } from '../../../shared/simulation'

/** The in/out classification an instrument belongs to (drives the header group). */
export type InstrumentGroup = 'input' | 'output' | 'both'

/**
 * Whether the instrument is opened per-pin (the existing scope/meter) or is a
 * single toggleable singleton (the Plotter + every new placeholder).
 */
export type InstrumentKind = 'pin' | 'singleton'

/**
 * ONE ARGUMENT ON AN INSTRUMENT BLOCK (#1014, epic #1007).
 *
 * Declarative, because the whole point of #1014 is that a new instrument gets a
 * block by describing it HERE, beside the `uses`/`hints` that already make it
 * light up — not by anyone editing block code.
 */
export interface InstrumentBlockArg {
  /** The Blockly input/field name, e.g. `VALUE`. Upper case by convention. */
  name: string
  /** What the block says in front of this argument. Omit for none. */
  label?: string
  /**
   * `number`, `text` and `boolean` are SOCKETS (any block can plug in, with a
   * shadow holding the default). `field` is a string typed on the block face,
   * for something that is a label rather than a value — a channel name.
   * `keyword` is a field too, but its text becomes the PYTHON KEYWORD of the
   * argument after it: the Plotter's `plot(temp=21.4)`, where the learner names
   * their own series.
   */
  kind: 'number' | 'text' | 'boolean' | 'field' | 'keyword'
  /** What the shadow or field starts as. */
  default: string | number
  /**
   * The Python keyword this becomes: `ch`, `unit`, `addr`. Positional when
   * absent. A keyword argument is only emitted when it DIFFERS from the
   * library's own default, so the common call stays short.
   */
  keyword?: string
  /**
   * Pass this socket's value as a ONE-ELEMENT LIST: `screen(["Hello"])`.
   *
   * Not a convenience. `screen(lines)` iterates `lines`, so handing it the bare
   * string `"Hello"` puts five one-character rows on the display — code that
   * runs, produces something, and is wrong in a way a beginner cannot read back
   * from the block. The socket is checked as a String so a list block can't be
   * plugged in and end up doubly wrapped.
   */
  list?: boolean
}

/** One block an instrument contributes to the palette (#1014). */
export interface InstrumentBlockDef {
  /** The `instruments.py` function this calls, e.g. `scope`. */
  fn: string
  /** The Blockly type id. Derived ones are all `snakie_inst_<something>`. */
  type: string
  /** The block text before its arguments, e.g. `oscilloscope sample`. */
  label: string
  /** Its arguments, in call order. */
  args: InstrumentBlockArg[]
  /** The block's tooltip. */
  tooltip: string
  /**
   * This call BLOCKS the program for a moment — a scan, not a print.
   *
   * Every other block here is a single cheap `print()` that is safe in a tight
   * loop; a scanner is not, and a child who puts one in `forever` sees their
   * program stutter with nothing to say why. The tooltip says so, in those
   * words, on the block itself.
   */
  slow?: boolean
}

/** Shipped instruments are listed everywhere; hidden ones keep their code but no entry point. */
export type InstrumentStatus = 'shipped' | 'hidden'

/** The catalogue shelf: things you read, things you drive, and tools. */
export type InstrumentShelf = 'read' | 'drive' | 'tools'

/** What a catalogue card says about an instrument besides its name and description. */
export interface InstrumentCatalogFacts {
  shelf: InstrumentShelf
  /** The part, pin or program it needs, in a few plain words. */
  needs: string
  /**
   * `ready` = it shows something real on the simulated board; `board` = it drives
   * hardware or a scan the simulator can't answer yet, so the card says it needs
   * a real board rather than leaving people to find out (audit #1385).
   */
  simulator: 'ready' | 'board'
}

/** One instrument's static descriptor — the dock/toolbar/palette all read this. */
export interface InstrumentDef {
  /** Stable id (the visibility-map key + the palette/dock key). */
  id: string
  /** Display name shown in the toggle, the palette row and the window title. */
  name: string
  /** Accent colour (icon + active text), from the handoff per-instrument accents. */
  accent: string
  /** Active-border colour — the accent at ~.45–.5 alpha (handoff). */
  border: string
  /** Inline SVG path/markup `d`-string(s) drawn at 24×24 in a `<path>`. */
  icon: string
  /** Inputs vs Outputs vs both — drives which header group the toggle sits in. */
  group: InstrumentGroup
  /** `pin` = per-pin (scope/meter), `singleton` = one toggleable instance. */
  kind: InstrumentKind
  /** One plain sentence on what the instrument is for (catalogue card, palette, help). */
  description: string
  /** How the full-page catalogue (#1387) files and explains this instrument. */
  catalog: InstrumentCatalogFacts
  /**
   * Whether people can find it (#1386). `hidden` takes the instrument out of every
   * list people browse (catalogue, rail, blocks palette) without deleting its
   * code, so it can come back once its audit bug (#1385) is fixed. A saved layout
   * that still names a hidden instrument loads as before. Absent = `shipped`.
   */
  status?: InstrumentStatus
  /** Why it is hidden, with the bug that brings it back. Shown to nobody but us. */
  hiddenReason?: string
  /**
   * The `parse-pins` peripheral type(s) that, when present in the active file,
   * mark THIS instrument as in-use. `undefined` for instruments with no cheap
   * code signal (still reachable via the palette, never auto-shown).
   */
  uses?: PinType[]
  /**
   * Cheap import/driver hints (lower-cased substrings). If the active file's
   * source contains any of these the instrument is also treated as in-use — for
   * peripherals `parse-pins` doesn't classify (e.g. an IMU/encoder/BLE driver).
   */
  hints?: string[]
  /**
   * The blocks this instrument contributes to the Blocks palette (#1014).
   *
   * Absent for an instrument with nothing a program would CALL: the Data Logger
   * records whatever is already being printed, the LED and Servo panels drive
   * hardware the Hardware palette (#1012) already covers directly. An
   * instrument that emits telemetry declares it here and gets a block, a
   * toolbox slot, an emitter and a help link with no other file touched.
   */
  blocks?: InstrumentBlockDef[]
}

/** A `<path d="…">` border alpha helper kept inline for clarity in the table. */

/**
 * THE registry — every dock instrument, in display order. The first three are
 * the existing real bodies (scope/meter are `pin`, plotter is a `singleton`);
 * the rest are the new `#110–#121` placeholders rendered through the shared
 * placeholder window until each panel issue lands its real body.
 */
export const INSTRUMENTS: InstrumentDef[] = [
  // --- Existing real bodies ------------------------------------------------
  {
    id: 'scope',
    name: 'Oscilloscope',
    accent: '#86ffb6',
    border: 'rgba(82,224,138,.45)',
    // square wave
    icon: 'M3 15 L3 9 L8 9 L8 15 L13 15 L13 9 L18 9 L18 15 L21 15',
    group: 'input',
    kind: 'pin',
    description: 'Watch a PWM pin as a live waveform.',
    catalog: { shelf: 'read', needs: 'A PWM pin', simulator: 'ready' },
    uses: ['pwm'],
    blocks: [
      {
        fn: 'scope',
        type: 'snakie_inst_scope',
        label: 'oscilloscope: plot %1 on channel %2',
        args: [
          { name: 'VALUE', kind: 'number', default: 0 },
          { name: 'CH', kind: 'field', default: 'ch1', keyword: 'ch' }
        ],
        tooltip: 'Send one sample to the Oscilloscope. Call it in a loop to draw a waveform.'
      }
    ]
  },
  {
    id: 'meter',
    name: 'Multimeter',
    accent: '#5fe0c8',
    border: 'rgba(70,214,187,.45)',
    // gauge + needle
    icon: 'M4 18 A9 9 0 0 1 20 18 M12 18 L16.6 12.4',
    group: 'input',
    kind: 'pin',
    description: 'Read an analog pin as a voltage, with min, max and average.',
    catalog: { shelf: 'read', needs: 'An analog (ADC) pin', simulator: 'ready' },
    uses: ['adc'],
    blocks: [
      {
        fn: 'meter',
        type: 'snakie_inst_meter',
        label: 'multimeter: show %1 %2 on channel %3',
        args: [
          { name: 'VALUE', kind: 'number', default: 0 },
          { name: 'UNIT', kind: 'field', default: 'V', keyword: 'unit' },
          { name: 'CH', kind: 'field', default: 'adc0', keyword: 'ch' }
        ],
        tooltip: 'Send one reading to the Multimeter, which tracks its min, max and average.'
      }
    ]
  },
  {
    id: 'plotter',
    name: 'Plotter',
    accent: '#7fc4f0',
    border: 'rgba(95,184,240,.45)',
    // trend line
    icon: 'M3 17 L9 11 L13 14.5 L21 6',
    group: 'input',
    kind: 'singleton',
    description: 'Graph any numbers your program prints, live.',
    catalog: { shelf: 'read', needs: 'Nothing, just print numbers', simulator: 'ready' },
    blocks: [
      {
        fn: 'plot',
        type: 'snakie_inst_plot',
        label: 'plot %1 = %2',
        args: [
          { name: 'NAME', kind: 'keyword', default: 'value' },
          { name: 'VALUE', kind: 'number', default: 0 }
        ],
        tooltip: 'Add one point to the Plotter. Each name is its own line on the chart.'
      }
    ]
  },
  {
    id: 'logger',
    name: 'Data logger',
    accent: '#c8a24a',
    border: 'rgba(200,162,74,.45)',
    // a printer with a sheet of paper feeding out
    icon: 'M6 4 h12 v5 H6 Z M4 9 h16 v6 H4 Z M7 15 h10 v5 H7 Z M9 18 h6',
    group: 'input',
    kind: 'singleton',
    description: 'Record readings over time and save them as a CSV.',
    catalog: { shelf: 'read', needs: 'Nothing, just print numbers', simulator: 'ready' }
  },

  // --- New placeholder bodies (#110–#121) ----------------------------------
  {
    id: 'gamepad',
    name: 'Gamepad',
    accent: '#b18cf0',
    border: 'rgba(177,140,240,.5)',
    // d-pad + button
    icon: 'M7 11 L11 11 M9 9 L9 13 M16 10 a1.4 1.4 0 1 0 0.01 0 M5 7 h14 a2 2 0 0 1 2 2 v6 a2 2 0 0 1 -2 2 H5 a2 2 0 0 1 -2 -2 V9 a2 2 0 0 1 2 -2 Z',
    group: 'output',
    kind: 'singleton',
    description: 'Drive your robot from an on-screen gamepad.',
    catalog: { shelf: 'drive', needs: 'A program that reads it', simulator: 'board' },
    hints: ['gamepad', 'joystick'],
    blocks: [
      {
        fn: 'start',
        type: 'snakie_inst_start',
        label: 'let Snakie drive this board',
        args: [],
        tooltip:
          "Put this once at the top. Snakie's panels can then run scans and drive the board while your program runs."
      },
      {
        fn: 'control.poll',
        type: 'snakie_inst_poll',
        label: 'check for Snakie commands',
        args: [],
        tooltip: 'Put this inside your forever loop so commands from Snakie get acted on.'
      }
    ]
  },
  {
    id: 'range',
    name: 'Range',
    accent: '#f0b94a',
    border: 'rgba(240,185,74,.5)',
    // sonar arcs
    icon: 'M5 18 A7 7 0 0 1 19 18 M8.5 18 A3.5 3.5 0 0 1 15.5 18 M12 18 v-1',
    group: 'input',
    kind: 'singleton',
    description: 'See distance from an ultrasonic or time-of-flight sensor.',
    catalog: { shelf: 'read', needs: 'HC-SR04 or VL53L0X', simulator: 'ready' },
    hints: ['hcsr04', 'hc-sr04', 'ultrasonic', 'vl53', 'tof', 'distance', 'range'],
    blocks: [
      {
        fn: 'distance',
        type: 'snakie_inst_distance',
        label: 'radar: show %1 mm on channel %2',
        args: [
          { name: 'MM', kind: 'number', default: 0 },
          { name: 'CH', kind: 'field', default: 'dist', keyword: 'ch' }
        ],
        tooltip: 'Send one distance reading, in millimetres, to the Range instrument.'
      }
    ]
  },
  {
    id: 'pot',
    name: 'Potentiometer',
    accent: '#e0a44a',
    border: 'rgba(224,164,74,.5)',
    // a rotary knob with an indicator + base
    icon: 'M12 12 m-8 0 a8 8 0 1 0 16 0 a8 8 0 1 0 -16 0 M12 12 L12 5 M12 20 v1',
    group: 'input',
    kind: 'singleton',
    description: 'Show a knob position as 0 to 100% on a dial.',
    catalog: { shelf: 'read', needs: 'A potentiometer on an ADC pin', simulator: 'ready' },
    hints: ['potentiometer', 'pot', 'poti']
  },
  {
    id: 'imu',
    name: 'IMU',
    accent: '#ff9b7a',
    border: 'rgba(255,155,122,.5)',
    // cube / orientation
    icon: 'M12 3 L20 7 L20 16 L12 20 L4 16 L4 7 Z M12 3 L12 12 M12 12 L20 7 M12 12 L4 7',
    group: 'input',
    kind: 'singleton',
    description: 'See which way your board is tilted and facing, in 3D.',
    catalog: { shelf: 'read', needs: 'MPU6050, ICM20948 or similar', simulator: 'ready' },
    hints: ['imu', 'mpu6050', 'mpu9250', 'lsm', 'icm20948', 'bno055', 'accel', 'gyro'],
    blocks: [
      {
        fn: 'imu',
        type: 'snakie_inst_imu',
        label: 'IMU: roll %1 pitch %2 yaw %3',
        args: [
          { name: 'ROLL', kind: 'number', default: 0 },
          { name: 'PITCH', kind: 'number', default: 0 },
          { name: 'YAW', kind: 'number', default: 0 }
        ],
        tooltip: 'Send an orientation, in degrees, to the IMU instrument.'
      }
    ]
  },
  {
    id: 'env',
    name: 'Barometer',
    accent: '#b58a3a',
    border: 'rgba(181,138,58,.5)',
    // an aneroid dial: circle + needle
    icon: 'M12 4 a8 8 0 1 1 0 16 a8 8 0 1 1 0 -16 M12 12 L16 8 M12 12 v0.01',
    group: 'input',
    kind: 'singleton',
    description: 'Temperature, pressure and humidity on one dial.',
    catalog: { shelf: 'read', needs: 'BME280, DHT22 or similar', simulator: 'ready' },
    hints: [
      'bme280',
      'bmp280',
      'bme680',
      'dht22',
      'dht11',
      'sht31',
      'aht20',
      'barometer',
      'weather'
    ],
    blocks: [
      {
        fn: 'env',
        type: 'snakie_inst_env',
        label: 'barometer: %1 °C  %2 hPa  %3 %%RH',
        args: [
          { name: 'TEMP', kind: 'number', default: 20 },
          { name: 'PRESSURE', kind: 'number', default: 1013 },
          { name: 'HUMIDITY', kind: 'number', default: 50 }
        ],
        tooltip: 'Send a weather reading to the Barometer instrument.'
      }
    ]
  },
  {
    id: 'led',
    name: 'LED',
    accent: '#ff6b5e',
    border: 'rgba(255,107,94,.5)',
    // glowing bulb
    icon: 'M12 4 a6 6 0 0 1 4 10.4 V17 H8 v-2.6 A6 6 0 0 1 12 4 Z M9 20 h6',
    group: 'output',
    kind: 'singleton',
    description: 'Switch an LED on and off, dim it, or set a colour.',
    catalog: { shelf: 'drive', needs: 'An LED or NeoPixels', simulator: 'board' },
    hints: ['neopixel', 'ws2812', 'led']
  },
  {
    id: 'psu',
    name: 'Bench PSU',
    accent: '#3ad07a',
    border: 'rgba(58,208,122,.5)',
    // a supply box with two terminal posts
    icon: 'M4 7 h16 v9 H4 Z M9 16 v3 M15 16 v3 M8 11 h3 M9.5 9.5 v3',
    group: 'output',
    kind: 'singleton',
    description: 'Set a supply voltage and current limit in the circuit sim.',
    catalog: { shelf: 'drive', needs: 'The Electronics circuit sim', simulator: 'ready' }
  },
  {
    id: 'servo',
    name: 'Servo',
    accent: '#ffd166',
    border: 'rgba(255,209,102,.5)',
    // a dial with a pointer arm
    icon: 'M4 14 a8 8 0 0 1 16 0 M12 14 L17 9',
    group: 'output',
    kind: 'singleton',
    description: 'Set a servo angle with a dial, or sweep it.',
    catalog: { shelf: 'drive', needs: 'A hobby servo', simulator: 'board' },
    // `hints` (not `uses:['pwm']`) so it lights up only when a servo library /
    // name appears — a bare PWM pin already offers the oscilloscope.
    hints: ['servo', 'sg90', 'mg90', 'mg996', 'pca9685']
  },
  {
    id: 'motor',
    name: 'Motor',
    accent: '#ff9f6e',
    border: 'rgba(255,159,110,.5)',
    // a DC motor: a round can with a shaft out of the right-hand side
    icon: 'M4 8 h10 v8 h-10 z M14 12 h6 M6 5 v-1 M12 5 v-1',
    group: 'output',
    kind: 'singleton',
    description: 'Drive two DC motors, with trim, brake and standby.',
    catalog: { shelf: 'drive', needs: 'A motor driver (TB6612, L298…)', simulator: 'board' },
    // `hints` rather than `uses`, since a motor driver is an I²C/bridge device
    // `parse-pins` can't classify from pin usage alone.
    hints: ['tb6612', 'motor', 'l298', 'drv8833', 'mx1508', 'grovemotordriver']
  },
  {
    id: 'poses',
    name: 'Poses',
    accent: '#7fe0a8',
    border: 'rgba(127,224,168,.5)',
    // three slider tracks with knobs — a pose bench
    icon: 'M4 6 h16 M4 12 h16 M4 18 h16 M9 6 m-2 0 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 M15 12 m-2 0 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0 M8 18 m-2 0 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0',
    group: 'output',
    kind: 'singleton',
    description: "Try your robot's saved poses live.",
    catalog: { shelf: 'drive', needs: 'Servos set up in Build', simulator: 'board' },
    // Lights up alongside the Servo panel — a rig with bound servos is what makes it useful.
    hints: ['servo', 'pose', 'rig', 'sg90', 'mg90', 'mg996']
  },
  {
    id: 'button',
    name: 'Button',
    accent: '#6fb4ee',
    border: 'rgba(111,180,238,.5)',
    // push button
    icon: 'M5 14 a7 7 0 0 1 14 0 M3 14 h18 M9 14 v-2 a3 3 0 0 1 6 0 v2',
    group: 'input',
    kind: 'singleton',
    description: 'Watch buttons and switches go up and down.',
    catalog: { shelf: 'read', needs: 'A button on any pin', simulator: 'ready' },
    hints: ['button', 'switch'],
    blocks: [
      {
        fn: 'button',
        type: 'snakie_inst_button',
        label: 'button %1 is pressed %2',
        args: [
          { name: 'NAME', kind: 'field', default: 'a' },
          { name: 'STATE', kind: 'boolean', default: 'True' }
        ],
        tooltip: 'Tell the Button instrument whether a button is down. True is pressed.'
      }
    ]
  },
  {
    id: 'buzzer',
    name: 'Buzzer',
    accent: '#ff7ac2',
    border: 'rgba(255,122,194,.5)',
    // speaker + waves
    icon: 'M4 9 H8 L13 5 V19 L8 15 H4 Z M16 9 a4 4 0 0 1 0 6 M18.5 7 a7 7 0 0 1 0 10',
    group: 'output',
    kind: 'singleton',
    description: 'Play notes and tunes on a piezo buzzer.',
    catalog: { shelf: 'drive', needs: 'A piezo buzzer', simulator: 'board' },
    hints: ['buzzer', 'piezo', 'tone', 'rtttl']
  },
  {
    id: 'sam',
    name: 'SAM',
    accent: '#f6a96b',
    border: 'rgba(246,169,107,.5)',
    // speech bubble with a tail
    icon: 'M4 5 h16 a1 1 0 0 1 1 1 v9 a1 1 0 0 1 -1 1 H9 l-4 4 v-4 H4 a1 1 0 0 1 -1 -1 V6 a1 1 0 0 1 1 -1 Z',
    group: 'output',
    kind: 'singleton',
    description: 'Make a buzzer speak the words you type.',
    catalog: { shelf: 'drive', needs: 'A buzzer and the sam library', simulator: 'board' },
    hints: ['sam', 'sam_render', 'software automated mouth']
  },
  {
    id: 'encoder',
    name: 'Encoder',
    accent: '#aee05e',
    border: 'rgba(174,224,94,.5)',
    // rotary knob + arrow
    icon: 'M12 12 m-7 0 a7 7 0 1 0 14 0 a7 7 0 1 0 -14 0 M12 12 L12 6 M16 8 l1.5 -1.5 M17.5 6.5 l-3 0 M17.5 6.5 l0 3',
    group: 'input',
    kind: 'singleton',
    description: 'Count the steps and direction of a rotary encoder.',
    catalog: { shelf: 'read', needs: 'A rotary encoder', simulator: 'ready' },
    hints: ['encoder', 'rotary'],
    blocks: [
      {
        fn: 'encoder',
        type: 'snakie_inst_encoder',
        label: 'encoder: count %1 on channel %2',
        args: [
          { name: 'COUNT', kind: 'number', default: 0 },
          { name: 'CH', kind: 'field', default: 'enc', keyword: 'ch' }
        ],
        tooltip: 'Send a rotary-encoder count to the Encoder instrument.'
      }
    ]
  },
  {
    id: 'i2c-display',
    name: 'Display',
    accent: '#5fd6f0',
    border: 'rgba(95,214,240,.5)',
    // small screen with text lines
    icon: 'M4 5 h16 a1 1 0 0 1 1 1 v12 a1 1 0 0 1 -1 1 H4 a1 1 0 0 1 -1 -1 V6 a1 1 0 0 1 1 -1 Z M7 9 h10 M7 12 h10 M7 15 h6',
    group: 'both',
    kind: 'singleton',
    description: 'See what your OLED, LCD or TFT screen is showing.',
    catalog: { shelf: 'drive', needs: 'SSD1306, LCD or ST7789', simulator: 'ready' },
    uses: ['i2c'],
    hints: ['ssd1306', 'sh1106', 'lcd', 'oled', 'st7789', 'tft', 'spi'],
    blocks: [
      {
        fn: 'screen',
        type: 'snakie_inst_screen',
        label: 'display: show %1',
        args: [{ name: 'LINES', kind: 'text', default: 'Hello', list: true }],
        tooltip:
          'Show a line of text on the Display instrument. Plug a list in to show several rows.'
      }
    ]
  },
  {
    id: 'font',
    name: 'Font editor',
    accent: '#a855c7',
    border: 'rgba(168,85,199,.5)',
    // a serif "A" on a baseline — the classic type-specimen mark
    icon: 'M4 18 L10 5 L14 5 L20 18 M7.5 13.5 h9 M3 21 h18',
    group: 'output',
    kind: 'singleton',
    description: 'Draw your own pixel font for a screen.',
    catalog: { shelf: 'tools', needs: 'Nothing', simulator: 'ready' },
    // Lights up alongside the display drivers — a custom font is for a screen.
    hints: ['writer', 'framebuf', 'ssd1306', 'sh1106', 'oled', 'st7789', 'font']
  },
  {
    id: 'wifi-scan',
    name: 'Wi-Fi scan',
    accent: '#5ab8ff',
    border: 'rgba(90,184,255,.5)',
    // wifi arcs
    icon: 'M3 9 A13 13 0 0 1 21 9 M6 12.5 A8.5 8.5 0 0 1 18 12.5 M9 16 A4 4 0 0 1 15 16 M12 19 h0.01',
    group: 'input',
    kind: 'singleton',
    description: 'List nearby Wi-Fi networks and how strong they are.',
    catalog: { shelf: 'read', needs: 'A Pico W or ESP32', simulator: 'board' },
    hints: ['network', 'wlan', 'wifi'],
    blocks: [
      {
        fn: 'wifi_scan',
        type: 'snakie_inst_wifi_scan',
        label: 'scan for Wi-Fi networks',
        args: [],
        slow: true,
        tooltip: 'List the Wi-Fi networks nearby.'
      }
    ]
  },
  {
    id: 'bluetooth',
    name: 'Bluetooth',
    accent: '#6f8cff',
    border: 'rgba(111,140,255,.5)',
    // bluetooth rune
    icon: 'M8 7 L16 17 L12 20 V4 L16 7 L8 17',
    group: 'input',
    kind: 'singleton',
    description: 'Find nearby Bluetooth devices.',
    catalog: { shelf: 'read', needs: 'A Pico W or ESP32', simulator: 'board' },
    hints: ['bluetooth', 'ble', 'ubluetooth', 'aioble'],
    blocks: [
      {
        fn: 'bt_scan',
        type: 'snakie_inst_bt_scan',
        label: 'scan for Bluetooth devices for %1 ms',
        args: [{ name: 'MS', kind: 'number', default: 4000 }],
        slow: true,
        tooltip: 'Look for nearby Bluetooth devices.'
      }
    ]
  },
  {
    id: 'turtle',
    name: 'Turtle',
    accent: '#6fce7f',
    border: 'rgba(111,206,127,.5)',
    // a turtle: a domed shell with a head and four short legs
    icon: 'M12 6 a6 6 0 0 1 6 6 a6 6 0 0 1 -6 6 a6 6 0 0 1 -6 -6 a6 6 0 0 1 6 -6 Z M12 4 v2 M6 8 l1.6 1.2 M18 8 l-1.6 1.2 M6 16 l1.6 -1.2 M18 16 l-1.6 -1.2',
    group: 'output',
    kind: 'singleton',
    description: 'Draw pictures with forward() and right().',
    catalog: { shelf: 'tools', needs: 'Nothing, runs anywhere', simulator: 'ready' },
    hints: ['turtle', 'forward(', 'fd(', 'penup', 'pendown']
  },
  {
    id: 'i2c-detect',
    name: 'I²C detect',
    accent: '#8fe0b8',
    border: 'rgba(143,224,184,.5)',
    // address grid
    icon: 'M4 4 h16 v16 H4 Z M4 9 h16 M4 14 h16 M9 4 v16 M14 4 v16',
    group: 'input',
    kind: 'singleton',
    description: 'Find which I²C devices are wired up, and their addresses.',
    catalog: { shelf: 'read', needs: 'An I²C bus', simulator: 'ready' },
    uses: ['i2c'],
    hints: ['i2c', 'scan']
  }
]

/** Is this instrument offered to people (#1386)? Absent status means shipped. */
export function isShipped(def: InstrumentDef): boolean {
  return (def.status ?? 'shipped') === 'shipped'
}

/** The instruments people can browse and open, in registry order (#1386). */
export function shippedInstruments(defs: InstrumentDef[] = INSTRUMENTS): InstrumentDef[] {
  return defs.filter(isShipped)
}

/** Quick id → def lookup built once from {@link INSTRUMENTS}. */
const BY_ID: Record<string, InstrumentDef> = Object.fromEntries(INSTRUMENTS.map((d) => [d.id, d]))

/** Look up one instrument by id (or `undefined` if unknown). */
export function instrumentById(id: string): InstrumentDef | undefined {
  return BY_ID[id]
}

/** Every SINGLETON instrument id (the per-id visibility map's keys). */
export const SINGLETON_IDS: string[] = INSTRUMENTS.filter((d) => d.kind === 'singleton').map(
  (d) => d.id
)

/** Every PIN-kind instrument id (scope/meter — the existing per-pin launchers). */
export const PIN_IDS: string[] = INSTRUMENTS.filter((d) => d.kind === 'pin').map((d) => d.id)

/**
 * Group the registry into the header's `Inputs` vs `Outputs` columns.
 *
 * A `both`-group instrument (the I²C display reads AND writes) is placed by
 * `bothInto` — defaults to `'input'` so it sits with the other I²C/sensor
 * instruments, matching the handoff's "sensibly placed" note — but the caller can
 * override. Order within each group follows registry order. Pure, returns fresh
 * arrays.
 */
export function groupInstruments(
  defs: InstrumentDef[] = INSTRUMENTS,
  bothInto: 'input' | 'output' = 'input'
): { input: InstrumentDef[]; output: InstrumentDef[] } {
  const input: InstrumentDef[] = []
  const output: InstrumentDef[] = []
  for (const d of defs) {
    const target = d.group === 'both' ? bothInto : d.group
    if (target === 'output') output.push(d)
    else input.push(d)
  }
  return { input, output }
}

/** Drop `#` comments (outside string literals) so prose can't mark an instrument in use. */
export function stripPythonComments(source: string): string {
  return source
    .split('\n')
    .map((line) => {
      let quote: string | null = null
      for (let i = 0; i < line.length; i++) {
        const c = line[i]
        if (quote) {
          if (c === '\\') i++
          else if (c === quote) quote = null
        } else if (c === '"' || c === "'") quote = c
        else if (c === '#') return line.slice(0, i)
      }
      return line
    })
    .join('\n')
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Does lower-cased `code` contain `hint` as a word (see {@link deriveInUse})? */
export function hintMatches(code: string, hint: string): boolean {
  const start = /^[a-z0-9]/.test(hint) ? '(?<![a-z0-9])' : ''
  const end = /[a-z]$/.test(hint) ? '(?![a-z])' : ''
  return new RegExp(start + escapeRe(hint) + end).test(code)
}

/**
 * Derive which instruments the active file's code declares as IN-USE.
 *
 * Cheap + best-effort: an instrument is in-use when (a) any of its `uses`
 * peripheral types appears in `parsePins(source)`, OR (b) any of its `hints`
 * words appears in the (lower-cased) code, comments left out — so a driver import like
 * `from mpu6050 import MPU6050` lights the IMU even though `parse-pins` can't
 * classify it. Returns the set of in-use instrument ids. Non-Python / empty
 * source ⇒ empty set. Pure (parse-pins is itself pure + DOM-free), unit-testable.
 */
export function deriveInUse(source: string, isPython: boolean): Set<string> {
  const inUse = new Set<string>()
  if (!isPython || !source) return inUse
  const conns = parsePins(source)
  const usedTypes = new Set<PinType>(conns.map((c) => c.type))
  // Hints match CODE, as whole words: comments are dropped, and a hint must
  // start a word ("imu" is not in "simulated", "rig" is not in "right"). A hint
  // ending in a digit is a part-number prefix ("vl53" → "vl53l0x").
  const lower = stripPythonComments(source).toLowerCase()
  for (const d of INSTRUMENTS) {
    const byType = d.uses?.some((t) => usedTypes.has(t)) ?? false
    const byHint = d.hints?.some((h) => hintMatches(lower, h)) ?? false
    if (byType || byHint) inUse.add(d.id)
  }
  // A call into the `instruments` module names its instrument outright:
  // `inst.plot(…)` is the Plotter, whatever pins the file does or doesn't use.
  for (const id of instrumentsForProgram(source)) inUse.add(id)
  return inUse
}

/**
 * Whether a placed part's driver `module` is already covered by an IN-USE
 * instrument — so the "your file doesn't import <module>" / "the board is missing
 * <module>" nag can be suppressed for a part the user drives through its
 * INSTRUMENT (the control/telemetry channel) instead of its driver library.
 *
 * A module matches an in-use instrument when that instrument's `id` equals the
 * module OR its `hints` list the module verbatim (e.g. the `servo` instrument's
 * id `servo` / hint `servo` covers the SG90 part's `library.module: servo`). Exact
 * matching only — a fuzzy match could wrongly hide a genuine missing-import.
 * Pure + unit-testable.
 */
export function moduleCoveredByInstrument(module: string, inUse: Set<string>): boolean {
  const m = module.trim().toLowerCase()
  if (!m) return false
  return INSTRUMENTS.some((d) => inUse.has(d.id) && (d.id === m || (d.hints ?? []).includes(m)))
}

/**
 * Which instruments can visualise/control each WATCHED-object kind (from a
 * `SNK BIND <name> <kind>` descriptor, emitted by `inst.watch(obj)`). A PWM →
 * Oscilloscope + Servo; an ADC → Multimeter + scope; an I²C bus → the scanner; a
 * bare Pin → LED/Button. So when the user binds a REAL object, the dock lights up
 * the instrument(s) that know how to show it — the type drives the UI.
 */
export const BOUND_KIND_INSTRUMENTS: Record<string, string[]> = {
  pwm: ['scope', 'servo'],
  servo: ['servo', 'poses'],
  adc: ['meter', 'scope', 'pot'],
  i2c: ['i2c-detect'],
  pin: ['led', 'button'],
  imu: ['imu'],
  env: ['env']
}

/** The instrument ids to mark in-use for the currently-bound objects (`name→kind`). */
export function instrumentsForBinds(binds: Record<string, string>): Set<string> {
  const out = new Set<string>()
  for (const kind of Object.values(binds)) {
    for (const id of BOUND_KIND_INSTRUMENTS[kind] ?? []) out.add(id)
  }
  return out
}

/**
 * The default per-singleton visibility map: in-use singletons start VISIBLE
 * (prominent), the rest start hidden (discoverable via the palette). The Plotter
 * is always-available, so when nothing marks it in-use we still default it ON so
 * the dock is never empty on first open. Pin-kind ids (scope/meter) are NOT
 * included — their visibility is summoned on open, kept as today.
 */
export function defaultVisibility(
  inUse: Set<string>,
  opts: { plotter?: boolean } = {}
): Record<string, boolean> {
  // `plotter: false` (#1361): a user new since the quiet-first-minute rule gets
  // the Plotter folded until their program prints numbers to plot — the
  // simulator's demo data on an empty graph is not their first minute.
  const plotterOn = opts.plotter ?? true
  const vis: Record<string, boolean> = {}
  for (const id of SINGLETON_IDS) {
    vis[id] = inUse.has(id) || (id === 'plotter' && plotterOn)
  }
  return vis
}

/**
 * Filter the registry for the "Add instrument" palette by a search query.
 *
 * Matches the query (case-insensitive, trimmed) against the instrument NAME and
 * DESCRIPTION; an empty query returns everything (so the palette opens showing
 * the full catalogue). Order follows registry order. Pure + unit-testable.
 */
export function filterPalette(query: string, defs: InstrumentDef[] = INSTRUMENTS): InstrumentDef[] {
  const q = query.trim().toLowerCase()
  if (!q) return defs.slice()
  return defs.filter(
    (d) => d.name.toLowerCase().includes(q) || d.description.toLowerCase().includes(q)
  )
}

/**
 * Per-instrument visibility flags (the grouped dock-header toggles), keyed by the
 * registry id — `scope` / `meter` for the per-pin instruments, plus every
 * singleton id (`plotter`, `gamepad`, …). A missing key reads as hidden. Extended
 * (#119) from the old fixed `{scope,meter,plotter}` shape so the dock can host the
 * full ~13-instrument set off one map.
 */
export type InstrumentVisibility = Record<string, boolean>

/** Read one instrument's visibility from the map (missing ⇒ hidden). */
export function isVisible(vis: InstrumentVisibility, id: string): boolean {
  return vis[id] === true
}

/**
 * Migrate a persisted visibility value into a full, current-shape map.
 *
 * Tolerates the OLD `{scope,meter,plotter}` shape (or any partial/garbage from a
 * previous version) stored in localStorage: every singleton id gets a concrete
 * boolean — using the persisted value when present, else `defaults[id]` (the
 * in-use-derived default), else `false`. `scope`/`meter` (per-pin kinds) keep
 * their persisted value (default hidden — they're summoned on open). Pure;
 * always returns a fresh map covering exactly the registry ids.
 */
export function normaliseVisibility(
  persisted: Partial<InstrumentVisibility> | undefined,
  defaults: Record<string, boolean>
): InstrumentVisibility {
  const p = persisted ?? {}
  const out: InstrumentVisibility = {}
  // Per-pin kinds: default hidden (summoned on open), honour any persisted value.
  for (const id of PIN_IDS) {
    out[id] = p[id] === true
  }
  for (const id of SINGLETON_IDS) {
    out[id] = typeof p[id] === 'boolean' ? (p[id] as boolean) : (defaults[id] ?? false)
  }
  return out
}

/** Helpers that feed an instrument but have no block of their own. */
const HELPER_INSTRUMENT: Record<string, string> = {
  read_adc: 'meter',
  read_pwm: 'scope',
  imu_quat: 'imu',
  i2c_scan: 'i2c-detect',
  screen_fb: 'i2c-display'
}

/**
 * The instruments a program DRAWS ON, from its `instruments` calls: `plot` →
 * Plotter, `meter`/`read_adc` → Multimeter, and so on. Narrower than
 * {@link deriveInUse} (whose substring hints light an instrument for a file
 * that merely mentions `scan`), because this one is used to OPEN instruments
 * unasked — when a lesson's "Open in Snakie" link arrives, the learner should
 * find the Plotter already showing. `inst.start(…)` is left out: it serves
 * several instruments and says nothing about which to show. Registry order.
 */
export function instrumentsForProgram(code: string): string[] {
  const calls = instrumentsHelperCalls(code)
  if (calls.size === 0) return []
  return INSTRUMENTS.filter(
    (d) =>
      d.blocks?.some((b) => b.fn !== 'start' && calls.has(b.fn)) ||
      Object.entries(HELPER_INSTRUMENT).some(([fn, id]) => id === d.id && calls.has(fn))
  ).map((d) => d.id)
}
