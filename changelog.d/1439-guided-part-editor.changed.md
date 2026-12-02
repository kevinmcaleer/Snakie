- **A guided Part editor (#1439, epic #1436).** The Part editor opens on the
  part instead of a form. New parts start from a sheet (start from a photo,
  copy a similar part, paste a product page, or a blank board) with a search
  of the library. Pins can be clicked onto a photo or typed in one line, and a
  pin card names each pin and sets what it does with chips; Snakie guesses the
  role from the name (`shared/pin-guess.ts`). The right panel is a "Make it
  better" checklist built from the completeness score (#1438); the old
  Details / Layers / Inspector / Board stack moved behind "Shape and layers"
  (also in the command palette). Product pages are read by
  `shared/product-page.ts` (Open Graph tags plus a "Pinout:" line), fetched by
  the main process on the desktop (`parts:fetchProductPage`) and directly on
  the web, where shops that block it get a photo or typed-names route instead.
  The editor's chrome moves to Flat: UI font and sentence case, theme tokens
  for inputs in both skins, a green accent on sliders and checkboxes, and a
  phone layout with Done always on screen and the panel as a sheet below the
  canvas.
