- **Build's 3-D model follows the board you pick.** Switching the project's
  microcontroller changed its name in Build but left the old board's shape in the
  3-D space. The body now takes the new board's shape where it stands, keeping its
  place and everything joined to it. Projects already showing the wrong board put
  themselves right when they are opened. `robot.yml` records which board the body
  shows (`boardPart`).
  In the browser, Build and Sync writes to `robot.yml` now reach every open view,
  as they already did on the desktop.
