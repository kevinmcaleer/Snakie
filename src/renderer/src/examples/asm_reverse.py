# Reverse a bytearray in place, in Arm assembler.
# Two pointers walk in from both ends, swapping bytes,
# until they meet. Watch the bytes swap in the
# workbench's memory strip: press "Step through it"
# beside def reverse_asm.

import micropython

word = bytearray(b"Snakie")


@micropython.asm_thumb
def reverse_asm(r0, r1):
    # r0 points at the first byte, r1 is how many.
    add(r1, r0, r1)
    sub(r1, 1)            # r1 points at the last byte
    label(loop)
    cmp(r0, r1)
    bcs(done)             # the pointers met: finished
    ldrb(r2, [r0, 0])
    ldrb(r3, [r1, 0])
    strb(r3, [r0, 0])
    strb(r2, [r1, 0])
    add(r0, 1)
    sub(r1, 1)
    b(loop)
    label(done)


reverse_asm(word, len(word))
print(word)
