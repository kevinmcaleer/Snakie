- **The exploded view follows the joints.** Each part in Build now backs off the
  part it is joined to along the joint's normal, and carries everything joined
  to it, so every joint opens in a straight line. Before, each part took its own
  path from where it stood, so chains drifted sideways and separated in
  directions that had nothing to do with their joints. Directions fall back to
  the axis of a moving joint, then to the side of the parent the part sits on.
  Parts leaving the same way line up in order, and the camera pulls back far
  enough to keep them all in shot in the animation and the saved video.
