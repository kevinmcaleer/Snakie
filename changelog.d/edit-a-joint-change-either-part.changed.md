- **Edit a joint after it is made.** The properties dialog in Build is now a
  panel docked on the right, at the same control sizes as the rest of the app.
  A joint's moving part, the part it is joined to, and the point on each can all
  be changed in place, and Swap round turns the joint about; nothing moves on
  screen until a point is picked. Join makes the joint as soon as both points
  are picked and carries on in the same panel. Also new there: Try it, Gap, Flip
  over, which servo drives the joint, and the screws that hold it, kept in
  robot.yml as `jointFixings`.
- **A saved joint note could be lost.** Reloading the model straight after a
  joint edit could read robot.yml from before the save and write the old notes
  back over the new ones.
