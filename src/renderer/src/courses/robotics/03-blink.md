## What you'll do

Making a light flash is the "hello world" of robots. In this lesson you'll make the LED on your board blink.

By the end, I can:

- make the board's LED blink
- change how fast it blinks
- explain what `while True` does

You'll need a Raspberry Pi Pico and a USB cable, or the virtual board.

**Starter:** think of three things at home with a light that blinks. Why do they blink instead of staying on?

```teacher
- **Time:** 50 minutes. Starter 5, main 30, challenges 10, plenary 5.
- **Kit:** a Pico per pair, or the virtual board.
- **Watch for:** indentation errors after `while True:`.
```

## Meet the code

The code is already in your editor. One idea at a time:

- `Pin("LED", Pin.OUT)` picks the little LED on the board and sets it to **OUT**, so the board can send power out to it.
- `while True:` means "keep doing this forever".
- `led.toggle()` flips the LED: on if it was off, off if it was on.
- `time.sleep(0.5)` waits half a second before the next flip.

## Run it

Press **Run** in the toolbar.

> Look at the board in the corner. The little LED next to the USB socket should be flashing.

Count the flashes for ten seconds. About how many did you see?

No flashing? Check the code matches this:

```python
from machine import Pin
import time

led = Pin("LED", Pin.OUT)

while True:
    led.toggle()
    time.sleep(0.5)
```

## Make it faster

`time.sleep(0.5)` waits half a second between flips. A smaller number means a shorter wait.

Change the last line to:

```python
    time.sleep(0.1)
```

Press **Run** again. Then try `2`. Which one looks like a heartbeat?

## Check your understanding

```quiz
? What will this code do?
    led = Pin("LED", Pin.OUT)
    for i in range(3):
        led.toggle()
        time.sleep(0.5)
- Blink forever
* Flash on, off, on, then stop with the LED on
- Turn the LED on once and stop
> `range(3)` runs the loop three times. Each `toggle()` flips the LED, so it goes on, off, on and stops there.
```

```teacher
**Answer:** B. The common mistake is A, from reading `for` as `while`.
```

## Challenges

Pick one. You can come back for the other.

- **Easier:** make the LED stay on for 1 second and off for 1 second.
- **Extension:** flash SOS in Morse code: three short, three long, three short. Use a `for` loop for each letter.

```teacher
**Easier answer:** replace `toggle()` with `led.on()`, `time.sleep(1)`, `led.off()`, `time.sleep(1)`.
```

## What did you learn?

Look back at the start. Can you now:

- make the board's LED blink?
- change how fast it blinks?
- explain what `while True` does?

Tell the person next to you: what would happen if you deleted `time.sleep`?

> Without the pause, the LED flips so fast it just looks on.
