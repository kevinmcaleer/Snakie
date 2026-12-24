- **Build starts empty: no demo arm and no base block.** A project with no
  robot used to show a bundled demo arm, listed under Components as if it were
  the user's, and "New robot" wrote a `base_link` slab (80 × 80 × 20 mm, larger
  than a Pico) that every part was then joined to. Both are gone. A project
  with no robot shows an empty space and the "Start your robot" card; a new
  robot is an empty `<robot>`, and the first part added (a board from
  Electronics, an STL, a simple shape) has no parent, so it is the root and the
  base, and later parts join on to it. A `<robot>` with no links is now a normal
  state for the view (grid, home camera, toolbar and panel) instead of the
  "Couldn't show this robot" error. Existing robots with a `base_link` are
  untouched.
