- **Virtual board runs MicroPython 1.29.0.** The WebAssembly interpreter behind
  the virtual board (web app and desktop simulator) moves from
  `@micropython/micropython-webassembly-pyscript` 1.28.0-6 to 1.29.0-6. Same
  loader API, module set and `.mpy` version (6), so no code changes were
  needed. Programs now see 1.29 behaviour, e.g. `str.encode()` /
  `bytes.decode()` reject unsupported encodings such as `latin-1` with
  `LookupError`, and `repr()` prints printable Unicode verbatim.
