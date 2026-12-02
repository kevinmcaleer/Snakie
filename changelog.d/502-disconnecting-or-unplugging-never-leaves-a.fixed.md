- **Disconnecting or unplugging never leaves a board operation hanging
  (#502).** Desktop: `MicroPythonRuntime.dispose()` now rejects pending execs
  (a running program's feed ends as on Stop) and a pending boot instead of
  dropping them; a serial `error` fails the pending read at once; `write()`
  keeps its own port reference so a disconnect between write and drain can't
  leave the promise unsettled.
