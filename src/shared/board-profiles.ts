/**
 * BOARD PROFILES — what Snakie knows about a specific board before you flash it.
 * =============================================================================
 *
 * The flash dialog used to ask the user for the mechanics (board TYPE, flash
 * offset, baud) and take the firmware list straight from Thonny's catalog. Two
 * things go wrong with that:
 *
 *  1. **The offset is the user's problem.** Only the original ESP32 flashes at
 *     `0x1000`; every other ESP chip is `0x0`. Get it wrong on an ESP32-S3 and
 *     esptool reports SUCCESS — it wrote the bytes — but the ROM finds no
 *     bootloader where it looks, so the board never boots and never comes back
 *     as a REPL. A silent, confusing failure.
 *  2. **Thonny's catalog is not complete.** It lists a XIAO ESP32C6 but no XIAO
 *     ESP32-S3, so a board plenty of people own simply isn't offerable.
 *
 * Naming the board first fixes both: the profile carries the mechanics, and it
 * exists whether or not an upstream catalog happens to know the board. The
 * catalog is then just where the firmware BINARY comes from — matched by chip
 * family, which is what a generic build is keyed on anyway.
 *
 * Kept dependency-free so the renderer, preload and main can all import it.
 */

/** How the firmware reaches the board. */
export type FlashMethod = 'esptool' | 'uf2' | 'daplink'

/**
 * A board we can describe precisely. `chipFamily` matches the `family` field in
 * Thonny's catalogs (`esp32s3`, `rp2`, …) so a profile can pre-select the right
 * firmware without the user knowing what an "ESP32-S3" is.
 */
export interface BoardProfile {
  id: string
  vendor: string
  model: string
  /** Vendor + model, for the picker. */
  label: string
  chipFamily: string
  method: FlashMethod
  /**
   * The board's **CircuitPython Board ID** — the per-board key circuitpython.org
   * publishes builds under, and the same string `boot_out.txt` prints (#756).
   *
   * Present only where a CircuitPython build genuinely exists for the board and
   * the id has been checked against the published catalog. Absent means exactly
   * that: CircuitPython has no build here (it dropped ESP8266 and the nRF51
   * micro:bit v1), or the profile names a chip generically rather than a board.
   * Never fill this in by guessing the slug — flashing another board's `.uf2`
   * leaves a board that needs re-flashing before it will talk again.
   */
  circuitPythonBoardId?: string
  /**
   * The board's **MicroPython BOARD name** — the name micropython.org publishes
   * its build under (`RPI_PICO_W`, `PIMORONI_TINY2040`), as it appears in the
   * download URL. Picking the profile then pre-selects that exact build in the
   * catalog instead of only the chip family.
   *
   * Same rule as {@link circuitPythonBoardId}: only set where micropython.org
   * publishes the build and the name has been checked against the catalog.
   * Absent means no micropython.org build is chosen for you.
   */
  micropythonBoard?: string
  /** esptool `write_flash` offset. Absent for non-esptool methods. */
  offset?: string
  /** Recommended baud; absent ⇒ the flasher default. */
  baud?: number
  /**
   * The board presents its own USB device rather than going through a bridge
   * chip. It therefore **re-enumerates after flashing** — the download-mode port
   * disappears and MicroPython's comes up as a different device — so the port
   * list must be re-read, and often the board replugged, before a REPL appears.
   * This is the single most common "the flash worked but nothing happened".
   */
  nativeUsb?: boolean
  /** Anything the user genuinely needs to know, shown next to the picker. */
  notes?: string
  /**
   * The chip name(s) `esptool flash-id` prints for this board, so identifying a
   * connected board can select its profile instead of leaving the user to find
   * it in a list of fifteen.
   *
   * Matched case-insensitively against `Chip type:`. Absent means "cannot be
   * recognised from the chip alone", which is the honest default — most ESP32
   * boards report the same generic part and nothing distinguishes them.
   *
   * A chip that several profiles claim is NOT resolved by picking the first:
   * {@link profilesForChip} returns them all and the caller offers a choice,
   * because silently selecting the wrong board sets the wrong flash offset.
   */
  matchChip?: readonly string[]
  /**
   * Erase the whole flash before writing — **on by default for every esptool
   * board**; set this to `false` only to opt a board OUT.
   *
   * It used to be opt-IN, and that was the wrong way round (#826). A leftover
   * partition table survives a plain `write_flash`, which only erases the range
   * it writes, and the board then boot-loops on `Image hash failed` /
   * `No bootable app partitions` — reading exactly like a failed flash even
   * though esptool verified every byte it wrote.
   *
   * The hazard is not a property of the BOARD, it is a property of what was on
   * the flash before, which no profile can know. Opt-in meant the flag was set
   * only on boards somebody had already been bitten by — a list of who had
   * complained, not of who was affected — and the generic `esp32-devkit` entry,
   * which is exactly what you pick when your board is not listed and its
   * provenance is therefore unknown, did not have it.
   *
   * Erasing unnecessarily costs about seven seconds and a filesystem the user is
   * replacing anyway. Not erasing costs a board that looks bricked.
   */
  eraseByDefault?: boolean
  /**
   * A firmware BUILD worth preferring for this board, and why.
   *
   * Advisory, NOT a hard requirement — the distinction matters. An ESP32-S3 with
   * octal PSRAM flashed with the plain build prints
   * `PSRAM ID read error … PSRAM enabled but initialization failed` at boot and
   * then **carries on booting**; it simply has no PSRAM. It is worth steering
   * people to the right variant, but a wrong one here is not why a board fails to
   * come up, and saying so sends them down a dead end.
   */
  preferredBuild?: { name: string; why: string; url?: string }
}

const ESP32_S3 = { chipFamily: 'esp32s3', method: 'esptool' as const, offset: '0x0', nativeUsb: true }
const ESP32_C3 = { chipFamily: 'esp32c3', method: 'esptool' as const, offset: '0x0', nativeUsb: true }
const ESP32_C6 = { chipFamily: 'esp32c6', method: 'esptool' as const, offset: '0x0', nativeUsb: true }
const RP2 = { chipFamily: 'rp2', method: 'uf2' as const }

/**
 * The boards Snakie knows how to set up. Deliberately curated rather than
 * generated: the point is to carry the things a catalog does not know — the
 * offset, whether the USB port survives a flash — for the boards people actually
 * bring to this app.
 */
export const BOARD_PROFILES: BoardProfile[] = [
  {
    id: 'xiao-esp32s3',
    vendor: 'Seeed Studio',
    model: 'XIAO ESP32-S3',
    label: 'Seeed Studio XIAO ESP32-S3',
    ...ESP32_S3,
    circuitPythonBoardId: 'seeed_xiao_esp32s3',
    eraseByDefault: true,
    preferredBuild: {
      name: 'ESP32_GENERIC_S3-SPIRAM_OCT',
      why: 'This board has 8 MB of octal-SPI PSRAM, so the SPIRAM_OCT build is the one that can use it. The plain ESP32_GENERIC_S3 build also runs — Seeed\u2019s own guide uses it — it just leaves the PSRAM unavailable and prints a PSRAM error at boot.',
      url: 'https://micropython.org/download/ESP32_GENERIC_S3/'
    },
    notes:
      'Native USB: after flashing, unplug and replug the board — MicroPython comes back on a different port than the bootloader used.'
  },
  {
    id: 'xiao-esp32c3',
    vendor: 'Seeed Studio',
    model: 'XIAO ESP32-C3',
    label: 'Seeed Studio XIAO ESP32-C3',
    ...ESP32_C3,
    circuitPythonBoardId: 'seeed_xiao_esp32c3'
  },
  {
    id: 'xiao-esp32c6',
    vendor: 'Seeed Studio',
    model: 'XIAO ESP32-C6',
    label: 'Seeed Studio XIAO ESP32-C6',
    ...ESP32_C6,
    circuitPythonBoardId: 'seeed_xiao_esp32c6'
  },
  {
    id: 'xiao-rp2040',
    vendor: 'Seeed Studio',
    model: 'XIAO RP2040',
    label: 'Seeed Studio XIAO RP2040',
    ...RP2,
    circuitPythonBoardId: 'seeeduino_xiao_rp2040',
    micropythonBoard: 'SEEED_XIAO_RP2040'
  },
  {
    id: 'xiao-rp2350',
    vendor: 'Seeed Studio',
    model: 'XIAO RP2350',
    label: 'Seeed Studio XIAO RP2350',
    chipFamily: 'rp2',
    method: 'uf2',
    circuitPythonBoardId: 'seeeduino_xiao_rp2350',
    micropythonBoard: 'SEEED_XIAO_RP2350'
  },
  {
    id: 'pico',
    vendor: 'Raspberry Pi',
    model: 'Pico',
    label: 'Raspberry Pi Pico',
    ...RP2,
    circuitPythonBoardId: 'raspberry_pi_pico',
    micropythonBoard: 'RPI_PICO',
    notes: 'Hold BOOTSEL while plugging in, so the RPI-RP2 drive appears.'
  },
  {
    id: 'pico-w',
    vendor: 'Raspberry Pi',
    model: 'Pico W',
    label: 'Raspberry Pi Pico W',
    ...RP2,
    // A different CircuitPython build from the plain Pico — same chip, different
    // board — which is exactly why the id is per board rather than per family.
    circuitPythonBoardId: 'raspberry_pi_pico_w',
    micropythonBoard: 'RPI_PICO_W',
    notes: 'Hold BOOTSEL while plugging in, so the RPI-RP2 drive appears.'
  },
  {
    id: 'pico2',
    vendor: 'Raspberry Pi',
    model: 'Pico 2',
    label: 'Raspberry Pi Pico 2',
    ...RP2,
    circuitPythonBoardId: 'raspberry_pi_pico2',
    micropythonBoard: 'RPI_PICO2',
    notes: 'Hold BOOTSEL while plugging in, so the RP2350 drive appears.'
  },
  {
    id: 'pico2-w',
    vendor: 'Raspberry Pi',
    model: 'Pico 2 W',
    label: 'Raspberry Pi Pico 2 W',
    ...RP2,
    circuitPythonBoardId: 'raspberry_pi_pico2_w',
    micropythonBoard: 'RPI_PICO2_W',
    notes: 'Hold BOOTSEL while plugging in, so the RP2350 drive appears.'
  },
  {
    // micropython.org publishes PIMORONI_TINY2040, and its mpconfigboard.h names
    // it "Pimoroni Tiny 2040 8MB". Pimoroni also sold a 2 MB Tiny 2040, which
    // CircuitPython builds separately (`pimoroni_tiny2040_2mb`); MicroPython does
    // not, and an 8 MB layout on 2 MB of flash puts the filesystem past the end
    // of the chip — so the note sends 2 MB owners to the Pico build, which is
    // the same RP2040 with a 2 MB layout.
    id: 'pimoroni-tiny-2040',
    vendor: 'Pimoroni',
    model: 'Tiny 2040',
    label: 'Pimoroni Tiny 2040',
    ...RP2,
    circuitPythonBoardId: 'pimoroni_tiny2040',
    micropythonBoard: 'PIMORONI_TINY2040',
    notes:
      'Hold BOOT while tapping RST (or while plugging in), so the RPI-RP2 drive appears. This build is for the 8 MB Tiny 2040; on the 2 MB version, pick Raspberry Pi Pico instead.'
  },
  {
    // micropython.org's PIMORONI_PICOLIPO is the 4 MB layout ("Pimoroni Pico
    // LiPo 4MB"), which runs on the 16 MB board too — it just leaves the extra
    // flash unused. CircuitPython splits the two (`pimoroni_picolipo_4mb` /
    // `_16mb`), and nothing here can tell which one is plugged in, so no
    // CircuitPython id: a guess would be the wrong board half the time.
    id: 'pimoroni-pico-lipo',
    vendor: 'Pimoroni',
    model: 'Pico LiPo',
    label: 'Pimoroni Pico LiPo (RP2040)',
    ...RP2,
    micropythonBoard: 'PIMORONI_PICOLIPO',
    notes:
      'Hold BOOT while tapping RESET (or while plugging in), so the RPI-RP2 drive appears. The MicroPython build is the 4 MB layout; it runs on the 16 MB board too, with a smaller filesystem.'
  },
  {
    // Cytron's own page states the board carries the same RP2040, the same
    // 264 KB of RAM and the same 2 MB of flash as a Pico, and names MicroPython
    // for the Pico as a supported way to use it — so the generic Pico build is
    // the right one and the mechanics are a Pico's. Its BOOT button is on the
    // board rather than the module, which is the only thing that differs in
    // practice, so the note says where to press.
    id: 'cytron-maker-pi-rp2040',
    vendor: 'Cytron',
    model: 'Maker Pi RP2040',
    label: 'Cytron Maker Pi RP2040',
    ...RP2,
    circuitPythonBoardId: 'cytron_maker_pi_rp2040',
    micropythonBoard: 'RPI_PICO',
    notes:
      'Hold the BOOT button while plugging in (or while tapping RESET), so the RPI-RP2 drive appears. The board ships with CircuitPython on it, so flashing MicroPython replaces what is already there.'
  },
  {
    id: 'esp32-devkit',
    vendor: 'Espressif',
    model: 'ESP32 DevKit',
    label: 'Espressif ESP32 DevKit (original ESP32)',
    chipFamily: 'esp32',
    method: 'esptool',
    // The ONE chip that is not 0x0.
    offset: '0x1000'
  },
  {
    id: 'adafruit-feather-esp32-v2',
    vendor: 'Adafruit',
    model: 'ESP32 Feather V2',
    label: 'Adafruit ESP32 Feather V2 (8 MB flash, 2 MB PSRAM)',
    chipFamily: 'esp32',
    method: 'esptool',
    // The original ESP32 — the one chip whose offset is not 0x0.
    offset: '0x1000',
    // What esptool prints for this board. The PICO-V3-02 packages its flash and
    // PSRAM on-die, which is distinctive enough to name — and no other profile
    // here claims it, so identifying the board resolves to exactly this one.
    matchChip: ['ESP32-PICO-V3-02'],
    circuitPythonBoardId: 'adafruit_feather_esp32_v2',
    // A CH9102F bridge, not native USB: the port stays put across a flash, so
    // no replug is needed the way it is on an S3.
    nativeUsb: false,
    // Erase-before-write is the default for every esptool board now (#826).
    //
    // NOT claimed as proven by this board: it boot-looped on `Image hash failed`
    // with a hash-verified write of a correct image, booted once after a full
    // erase, and then reverted to boot-looping with byte-identical flash
    // content. An image that boots once and then does not, without the flash
    // changing, is not a flashing problem — see #828. The erase default stands
    // on the general argument in #826, not on this board.
    //
    // The catalog has no SPIRAM build for the plain ESP32 family (Thonny's
    // `ESP32 / WROOM` entry carries no variants at all), so the PSRAM build is
    // named here instead — it exists upstream, it is just not offered.
    preferredBuild: {
      name: 'ESP32_GENERIC-SPIRAM',
      why: 'This board has 2 MB of PSRAM, and only the SPIRAM build can use it. The firmware catalog does not offer that build for this family, so Snakie fetches it directly.',
      url: 'https://micropython.org/download/ESP32_GENERIC/'
    },
    notes:
      'Hold BOOT, tap RESET, then release BOOT to enter download mode — this board does not auto-reset into the bootloader. It also ships with factory firmware, so Snakie erases the flash first by default; without that the board can boot-loop on a leftover partition table.'
  },
  {
    id: 'esp32-s3-generic',
    vendor: 'Espressif',
    model: 'ESP32-S3 (generic)',
    label: 'Espressif ESP32-S3 (generic)',
    ...ESP32_S3,
    eraseByDefault: true
  },
  {
    id: 'esp32-c3-generic',
    vendor: 'Espressif',
    model: 'ESP32-C3 (generic)',
    label: 'Espressif ESP32-C3 (generic)',
    ...ESP32_C3
  },
  {
    id: 'esp32-p4-generic',
    vendor: 'Espressif',
    model: 'ESP32-P4 (generic)',
    label: 'Espressif ESP32-P4 (generic)',
    chipFamily: 'esp32p4',
    method: 'esptool',
    // Not 0x0: the P4 keeps its first two sectors and boots from 0x2000.
    offset: '0x2000',
    matchChip: ['ESP32-P4'],
    micropythonBoard: 'ESP32_GENERIC_P4',
    notes:
      'ESP32-P4 chips before revision 3 need the PRE_REV3 build. Snakie reads the revision off the chip when it connects and fetches the right one, so you do not need to know which you have.'
  },
  {
    // Waveshare ESP32-P4-Pico (SKU 32094): Pico-sized, ESP32-P4NRW32 (32 MB
    // PSRAM in package) + 32 MB flash, no WiFi co-processor, Type-C through a
    // CH343 USB-serial chip (VID 0x1a86 / PID 0x55d3, seen on Kev's board
    // 2026-12-09). Specs: waveshare.com/esp32-p4-pico.htm.
    id: 'waveshare-esp32-p4-pico',
    vendor: 'Waveshare',
    model: 'ESP32-P4-Pico',
    label: 'Waveshare ESP32-P4-Pico',
    chipFamily: 'esp32p4',
    method: 'esptool',
    offset: '0x2000',
    // A CH343 bridge, not the chip's own USB: the port stays put across a
    // flash, so Snakie can reconnect without a replug.
    nativeUsb: false,
    matchChip: ['ESP32-P4'],
    micropythonBoard: 'ESP32_GENERIC_P4',
    // The ESP32-P4NRW32 (no X) is micropython.org's own example of a chip
    // before revision 3. The flasher still checks the chip and swaps to the
    // plain build if this board turns out to carry a newer one.
    preferredBuild: {
      name: 'ESP32_GENERIC_P4-PRE_REV3',
      why: 'This board’s ESP32-P4NRW32 is an early (v1) chip, which only runs the PRE_REV3 build. Snakie checks the chip before writing and switches build if it is newer.',
      url: 'https://micropython.org/download/ESP32_GENERIC_P4/'
    },
    notes:
      'Plug in with the Type-C port (not the 4-pin USB header). If Snakie cannot reach the bootloader, hold BOOT, tap RST, then let go of BOOT and press Flash again.'
  },
  {
    id: 'esp8266',
    vendor: 'Espressif',
    model: 'ESP8266',
    label: 'Espressif ESP8266',
    chipFamily: 'esp8266',
    method: 'esptool',
    offset: '0x0'
  },
  {
    id: 'microbit-v2',
    vendor: 'BBC',
    model: 'micro:bit v2',
    label: 'BBC micro:bit v2',
    chipFamily: 'nrf52',
    method: 'daplink',
    circuitPythonBoardId: 'microbit_v2'
  },
  {
    // No `circuitPythonBoardId`: CircuitPython has no nRF51 build, so the v1 can
    // only ever be flashed with MicroPython here.
    id: 'microbit-v1',
    vendor: 'BBC',
    model: 'micro:bit v1',
    label: 'BBC micro:bit v1',
    chipFamily: 'nrf51',
    method: 'daplink'
  }
]

/** Look a profile up by id. */
export function boardProfile(id: string): BoardProfile | undefined {
  return BOARD_PROFILES.find((b) => b.id === id)
}

/**
 * Does a firmware family fit this board?
 *
 * The check that catches the mistake worth catching: an ESP32-S3 flashed with an
 * original-ESP32 build (or vice versa) writes cleanly and never boots. Compared
 * loosely on the family string, because a catalog may say `rp2` where a profile
 * says `rp2` but a variant says `RPI_PICO_W`.
 */
export function familyFitsBoard(profile: BoardProfile, family: string): boolean {
  return family.trim().toLowerCase() === profile.chipFamily
}

/**
 * A one-line warning when the chosen firmware does not match the chosen board,
 * or `null` when it is fine. Phrased as what will happen, because "incompatible"
 * does not tell anyone why their board went quiet.
 */
export function firmwareMismatch(profile: BoardProfile, family: string): string | null {
  if (!family || familyFitsBoard(profile, family)) return null
  return `That firmware is for ${family} — a ${profile.model} is ${profile.chipFamily}. It will flash without error and the board will not start.`
}

/**
 * Is this firmware FILE the right kind for how the board is flashed? (#685)
 *
 * esptool writes raw bytes to an address. Hand it a `.uf2` and it writes the
 * container verbatim — UF2 is a wrapper of 512-byte blocks each carrying 256
 * bytes of payload, so what lands at `0x0` is block headers, not a bootloader.
 * Every step still reports success: esptool wrote what it was given, and the
 * verify pass checks that same data. The board then boot-loops, with nothing
 * anywhere saying why.
 *
 * The 2× size is the tell — a UF2 is roughly double the `.bin` it wraps.
 *
 * Returns a message naming the mismatch, or `null` when the file fits.
 */
export function firmwareFileIssue(method: FlashMethod, path: string): string | null {
  const name = path.trim().toLowerCase()
  if (!name) return null
  const ext = name.slice(name.lastIndexOf('.'))
  if (method === 'esptool') {
    if (ext === '.bin') return null
    if (ext === '.uf2') {
      return 'That is a .uf2 file, which esptool cannot flash — it would write the container instead of the firmware, and the board would not start. Download the .bin build for this chip instead.'
    }
    return `esptool needs a .bin file; this is ${ext || 'a file with no extension'}.`
  }
  if (method === 'uf2') {
    return ext === '.uf2' ? null : `This board is flashed by copying a .uf2 file; this is ${ext || 'a file with no extension'}.`
  }
  return ext === '.hex' ? null : `A micro:bit is flashed by copying a .hex file; this is ${ext || 'a file with no extension'}.`
}

/** The flash method implied by a coarse board type, for callers without a profile. */
export function methodForBoardType(board: 'esp32' | 'esp8266' | 'rp2040' | 'microbit'): FlashMethod {
  return board === 'rp2040' ? 'uf2' : board === 'microbit' ? 'daplink' : 'esptool'
}

/**
 * The profiles that claim a chip, as `esptool flash-id` reported it.
 *
 * Returns ALL of them, never a best guess. One match is something the dialog can
 * act on; several is a question it has to ask, because choosing wrongly between
 * two boards on the same chip can mean the wrong flash offset — which writes
 * cleanly and leaves the board dead. Zero is the normal case: most ESP32 boards
 * report a generic part that says nothing about which board it is on.
 */
export function profilesForChip(chip: string | undefined): BoardProfile[] {
  const c = (chip ?? '').trim().toUpperCase()
  if (!c) return []
  return BOARD_PROFILES.filter((p) =>
    (p.matchChip ?? []).some((m) => m.trim().toUpperCase() === c)
  )
}
