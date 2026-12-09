# The smallest Arm assembler function: add two numbers.
# Arguments arrive in r0 and r1, and whatever is left
# in r0 at the end is what Python gets back.
# Press "Step through it" beside def add_asm.

import micropython


@micropython.asm_thumb
def add_asm(r0, r1):
    add(r0, r0, r1)


print(add_asm(40, 2))
