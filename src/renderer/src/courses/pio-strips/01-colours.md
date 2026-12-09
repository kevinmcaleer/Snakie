## One word per LED

Your driver from **<abbr tabindex="0" title="Programmable input/output: small helpers in the chip that run tiny programs with exact timing">PIO</abbr> from zero** sends 24 bits for each `sm.put()`. The first LED keeps them and passes the rest along, so the second `sm.put()` lights the second LED, and so on.

A <abbr tabindex="0" title="A small chip inside each LED that reads colours from one data wire (NeoPixels use it)">WS2812</abbr> wants its colour as **green, red, blue**, 8 bits each. The `colour()` function in the editor builds that from the red, green, blue you'd expect:

```python
def colour(r, g, b):
    return (g << 16) | (r << 8) | b
```

`sm.put(p, 8)` shifts it 8 places left, because the program sends the *top* 24 bits of each 32-bit word.

## Paint the strip

`show()` sends a whole list. Try a few:

```python
show([colour(0, 40, 0)] * NUM_LEDS)                  # all green
show([colour(40, 0, 0), colour(0, 0, 40)] * (NUM_LEDS // 2))   # red, blue, red, blue
```

Step through it in the workbench to watch the bits of the first colour leave the <abbr tabindex="0" title="Output shift register: where pull() puts a value so out() can send its bits">OSR</abbr>.

```quiz
? What does `colour(255, 0, 0)` send to a WS2812?
- 0xFF0000: red first
* 0x00FF00: green byte 0, red byte 255, blue byte 0
- 0x0000FF: blue
> WS2812 reads green, then red, then blue.
```
