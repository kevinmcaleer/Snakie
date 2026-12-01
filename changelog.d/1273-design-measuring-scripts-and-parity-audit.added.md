- **Design measuring scripts and a light/dark parity audit (#1273).** This is
  pass 1 of the Flat design system (epic #1377), and it only measures. Three
  new commands:
  - `npm run design:contrast` scores 41 token pairings in both skins.
  - `npm run design:rendered` renders 16 screens of the web build in headless
    Chromium, in both skins, and scores every run of text against the real
    pixels behind it.
  - `npm run design:audit` counts tokens per skin, raw colour, type, spacing,
    radius, shadow and z-index values, literal `var()` fallbacks and TS/TSX
    colours. It also tallies UI pattern sprawl, the Soft Shell residue in each
    stylesheet, and which sheets would out-rank `flat.css` without its
    `:root:not(#flat)` prefix.

  The findings are in `docs/design/theme-parity-audit.md`, which also answers
  spike #1378 with a surface-by-surface table and a removal order.
  `docs/design/ui-inventory.md` maps the screens and patterns, and
  `docs/design/design-system.md` sets out the charter, the Flat colour roles
  and the 2.0 principles. No UI change.
