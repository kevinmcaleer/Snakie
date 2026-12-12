# UART pins checked properly

The Code editor no longer underlines UART pins that work, such as `UART(0, tx=Pin(0), rx=Pin(1))` on a Raspberry Pi Pico. The pin check now knows what every pin on RP2040 and RP2350 boards can do, and the Pico board views show UART TX and RX beside the pins that have them.
