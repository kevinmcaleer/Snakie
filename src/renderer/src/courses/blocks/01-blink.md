# Make a light blink

Every first program in electronics does the same thing: it makes something
happen that you can see from across the room.

The blocks on the canvas say it out loud:

> **forever** — **toggle LED on Onboard LED** — **wait 400 milliseconds**

The onboard LED is the tiny light on the board itself, so there is nothing to wire up.

*Toggle* means "flip it": on becomes off, off becomes on. Do that forever, with a
pause each time round, and you have a blink.

## Try it

Press **Run**. With no board plugged in, choose **Use the virtual board** and
your program runs on screen, so this works on any computer.

Now look at the **Python** on the right. It says exactly what the blocks say:

```python
while True:
    onboard_led.toggle()
    time.sleep_ms(400)
```

Near the top it also says which light that is: `Pin("LED", Pin.OUT)` on a
Pico W, or `Pin(25, Pin.OUT)` on a plain Pico. Snakie picks the right one for
the board you have chosen.

You didn't write that by typing it — but you did write it.

## Change something

- Make the pause **50** instead of 400. What happens to the blink?
- Make it **2000**. Is it still blinking, or is it something else now?
- Got an LED wired to a pin? Click **Onboard LED** on the block, pick that
  pin (say **GP15**) and blink your own light instead.

Watch the Python change as you do. That number in the blocks and that number in
the code are the same number.
