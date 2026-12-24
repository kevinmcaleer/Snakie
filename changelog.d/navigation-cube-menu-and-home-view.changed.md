- **The navigation cube in Build has a proper view menu, and a home view you can set.** The clipped
  projection dropdown and the glasses button are now one menu: Go home, Set as home view, Reset home view,
  Zoom to fit, Perspective, Orthographic and 3-D glasses. The home view is saved with the project
  (`robot.homeView` in `robot.yml`) and Build opens at it. A Zoom to fit button joins Home in the cube's
  corners; both show on hover, on keyboard focus and always on touch. Switching projection keeps the
  view instead of jumping to home, and orbiting away from a top or bottom view no longer rolls the camera.
