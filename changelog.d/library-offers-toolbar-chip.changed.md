- **Library offers are a toolbar chip, not banners above the app.** The
  instrument (#108) and turtle (#1003) library install / update offers were
  full-width amber rows above the toolbar, so two of them pushed the whole app,
  code included, down two rows. They now share one calm chip at the right of the
  toolbar ("Library update" / "Board libraries") whose card floats over the app,
  with one green Update / Install button and Not now. An `ImportError` for a
  missing library opens the card. In a new user's first session the chip waits
  for their first Run (#1361). `InstrumentLibBanner` and `NoticeStack` are gone.
