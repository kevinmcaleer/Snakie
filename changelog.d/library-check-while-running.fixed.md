- **No false "A newer Snakie library is available" after Run and Stop.** The
  library version check talks to the board over the raw REPL; started while a
  program was running it read nothing back and called the board's current
  instrument and turtle libraries out of date (every time on the virtual board).
  The check now waits until no program is running, and a check a Run interrupts
  is thrown away and done again once the program stops.
