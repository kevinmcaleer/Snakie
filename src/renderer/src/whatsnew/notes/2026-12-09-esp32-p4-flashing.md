# Flash ESP32-P4 boards, including the Waveshare ESP32-P4-Pico

The Waveshare ESP32-P4-Pico is now in the Board list and Board Finder. Flashing any ESP32-P4 now writes to the right place, and Snakie reads the chip first so older P4 chips get the build they need.

- Flashing no longer asks you to disconnect first: Snakie lets go of the board, flashes it, and reconnects afterwards.
- If something else is using the board's port, the flash window says so and tells you what to do, instead of sitting on "Flashing…".
