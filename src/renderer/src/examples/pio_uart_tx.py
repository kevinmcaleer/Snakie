# Send serial (UART) with PIO, from the
# MicroPython docs. Start bit, 8 data bits
# with the lowest first, stop bit: 8 cycles
# per bit at 8 x 115200 Hz = 115200 baud.
# Connect GP0 to a USB-serial adapter's RX.

import rp2
from machine import Pin


@rp2.asm_pio(sideset_init=rp2.PIO.OUT_HIGH,
             out_init=rp2.PIO.OUT_HIGH,
             out_shiftdir=rp2.PIO.SHIFT_RIGHT)
def uart_tx():
    pull()                      # wait for a byte
    set(x, 7)  .side(0)  [7]    # start bit
    label("bitloop")
    out(pins, 1)         [6]    # one data bit
    jmp(x_dec, "bitloop")
    nop()      .side(1)  [6]    # stop bit


sm = rp2.StateMachine(0, uart_tx, freq=8 * 115200,
                      sideset_base=Pin(0), out_base=Pin(0))
sm.active(1)

for c in "Hello from PIO\r\n":
    sm.put(ord(c))
