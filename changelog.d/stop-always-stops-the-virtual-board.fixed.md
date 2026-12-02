- **Stop always stops the virtual board.** Pressing Run while a program was
  running and then Stop brought the program straight back: the second Run's
  pin watch was queued behind the loop, Stop's reboot rejected it, and the run
  still sent its program to the fresh interpreter (no board-view LED, and the
  button had already turned into Reset, whose Ctrl-D the busy interpreter never
  read). Runs now carry a generation that Stop bumps, and Run while a program
  runs replaces it. Shared by the web and desktop simulators
  (`src/shared/sim-program-runner.ts`), with unit and e2e tests.
