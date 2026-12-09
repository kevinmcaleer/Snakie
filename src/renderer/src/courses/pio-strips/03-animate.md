## Python plans, PIO sends

For animation, Python works out each frame's colours and the state machine sends them. Python can be as slow as it likes between frames; the bits within a frame are always exact.

The program in the editor moves a rainbow along the strip. `wheel()` turns a number from 0 to 255 into a colour around the colour wheel, already in green, red, blue order and scaled by `BRIGHT`.

## The pause that says "show it"

A <abbr tabindex="0" title="A small chip inside each LED that reads colours from one data wire (NeoPixels use it)">WS2812</abbr> holds its new colour once the data wire stays low for more than about 50 µs. The `time.sleep_ms(20)` between frames does that, and sets the speed: 50 frames a second.

Try changing:

- `step += 4` to `step += 1` for a slower rainbow;
- `i * 256 // NUM_LEDS` to `i * 16` for a tighter one;
- `BRIGHT` to 10 for a dimmer glow.

```quiz
? The rainbow should move twice as fast. What's the simplest change?
- Double freq in StateMachine
* Double how much step goes up each frame
- Remove the sleep
> Changing `freq` would break the WS2812 timing. The animation's speed is all in Python.
```
