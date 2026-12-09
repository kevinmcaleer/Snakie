- **Send project to board, optionally as compiled .mpy (#1479).** A new Send
  project dialog (palette "Send project to board…", and the Files send arrow
  when a folder is highlighted) lists what happens to every file before
  anything moves. The open project goes to the top of the board so `main.py`
  runs at boot; another highlighted folder is still copied in as a folder.
  Ticking "Send as compiled .mpy" (remembered per project) compiles each module
  with the bundled mpy-cross and sends the bytes, keeps `main.py`/`boot.py` as
  source, and removes the stale `.py` that MicroPython would otherwise import
  instead (unticked, a stale `.mpy` is removed). The capability probe now reads
  `sys.implementation._mpy`, so the .mpy version is matched to the firmware and
  files with native/viper/asm code get the board's `-march`; anything that
  can't be matched or compiled goes as source with the reason shown. A running
  program is stopped first. New `mpy.compileText` on desktop (IPC) and web
  (worker) returns bytes without writing a file.
