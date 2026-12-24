## Set joint limits 🛑

A joint limit is a fence for a joint. It says "you may turn this far, and no further" — so your robot can't bend a leg backwards or spin a servo past where the real one stops.

A hinge turns around a spot. A slider moves along a line. Without limits they'd keep going forever!

- **From** — the smallest angle (or distance) allowed.
- **To** — the biggest allowed.
- The pose slider will only move *between* those two numbers.

### Try it

1. Open the **Robot View** and click the small joint symbol beside a part you joined earlier (a hinge is easiest).
2. In the joint panel on the right, find **From** and **To**, under **How it moves**.
3. Set **From** to `-90` and **To** to `90`.
4. Press **Try it** and watch the part stop right at the fence, both ways.
5. Try tighter numbers, like `-30` and `45`, and press it again.

### Now you

Give an arm a "no droop" rule: set a shoulder joint's **From** to `0` so it can lift up but never sag below level. Then **Export URDF** to save it.

> Real servos have limits too. Matching them here means your robot moves the same on screen as it does on the bench. 🦾
