- **Saving the exploded view gives an MP4 again.** Frames were handed to the
  encoder without a duration, which browsers now pass on as missing, so every
  frame was rejected and the video fell back to a GIF.
