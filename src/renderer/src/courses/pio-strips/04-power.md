## Every LED draws current

At full white a <abbr tabindex="0" title="A small chip inside each LED that reads colours from one data wire (NeoPixels use it)">WS2812</abbr> can draw about 60 mA. Thirty of them is 1.8 A, far more than a USB port gives. Run the program in the editor to work out your strip's worst case.

## Keep it safe

- Keep `BRIGHT` low (under 50) while the strip runs from the Pico's USB power.
- For longer strips, power the strip from its own 5 V supply, and **join its ground to the Pico's GND**.
- A 300 to 500 Ω resistor in the data wire and a big capacitor (1000 µF) across the strip's power help it start cleanly.
- WS2812s want 5 V data, but most work from the Pico's 3.3 V over a short wire. If the first LED flickers, a level shifter fixes it.

```quiz
? A 60-LED strip, full white. What should power it?
- The Pico's USB
- A 3.3 V pin
* A separate 5 V supply, grounds joined
> 60 × 60 mA is 3.6 A: much more than USB or the Pico's pins can give.
```
