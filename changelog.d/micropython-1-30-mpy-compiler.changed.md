- **MicroPython 1.30.0: `.mpy` compiler and firmware list.** The bundled
  `mpy-cross` is rebuilt from the v1.30.0 tag, and the board index now offers
  the 1.30.0 firmware. The `.mpy` format is unchanged (v6.3), so files compiled
  by Snakie still load on boards running 1.29 and earlier v6.3 releases.
  `scripts/build-mpy-cross.sh` can also build with a local `emcc` when there is
  no Docker.
