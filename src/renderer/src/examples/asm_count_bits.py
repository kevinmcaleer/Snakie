# Count how many bits are 1 in a number, in Arm assembler.
# Each time round the loop, r0 & (r0 - 1) clears the lowest
# 1 bit, so the loop runs once per 1 bit.
# Press "Step through it" beside def count_bits.

import micropython

value = 0b1011_0110


@micropython.asm_thumb
def count_bits(r0):
    mov(r1, 0)            # the count
    cmp(r0, 0)
    beq(done)             # no bits at all
    label(loop)
    add(r1, 1)
    sub(r2, r0, 1)        # r2 = r0 - 1
    and_(r0, r2)          # clear the lowest 1 bit
    bne(loop)             # any 1 bits left?
    label(done)
    mov(r0, r1)


print(count_bits(value))
print(bin(value).count("1"))  # Python's own answer, to check
