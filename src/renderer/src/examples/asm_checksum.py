# Add up every byte of a buffer in Arm assembler.
# Press "Step through it" beside def checksum_asm to
# watch it one instruction at a time: the registers,
# the bytes it reads and how many cycles it takes.
# It runs on a Pico, a Pico 2 and the virtual board.

import micropython

frame = bytearray(b"Snakie!" * 27)


@micropython.asm_thumb
def checksum_asm(r0, r1):
    # r0 points at the bytes, r1 is how many. Result in r0.
    mov(r2, 0)            # running total
    label(loop)
    ldrb(r3, [r0, 0])     # read one byte
    add(r2, r2, r3)       # add it on
    add(r0, 1)            # move to the next byte
    sub(r1, 1)            # one fewer to go
    bne(loop)             # not done yet? go round again
    mov(r0, r2)           # the answer goes back in r0


print(checksum_asm(frame, len(frame)))
print(sum(frame))  # Python's own answer, to check
