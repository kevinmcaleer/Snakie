- **Blocks: callbacks keep their names.** A function passed as a value
  (`handler=on_press`, `callback=tick`) regenerated as `on_press_`, a name
  nothing defined, so the program crashed. The same happened to `time.time()`
  in a program with no `import time`. A variable that is only ever read, and
  shares its name with a function or an import, is now that thing. The
  round-trip gate also refuses a conversion that uses a new, undefined name.
- **Blocks: multi-line strings are no longer indented** along with the function
  they are in, which changed their contents.
- **Blocks: bare `sleep`, `sleep_ms` and `sleep_us`** are read as wait blocks
  after `from time import …`, and are written back the way they were typed.
