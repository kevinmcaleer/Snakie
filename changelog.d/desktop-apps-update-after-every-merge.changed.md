- **Desktop apps update after every merge, like the web app.** `version-bump.yml`
  now dispatches `release.yml` once the patch bump lands, and that run builds
  every installer, tags `vX.Y.Z` on the commit it built and publishes the
  release (no draft, no hand-pushed tag), so the in-app updater offers it within
  the hour. Release notes are the What's new notes added since the last release
  plus GitHub's merged-PR list. A burst of merges builds only the newest, and a
  version that is already published is skipped. A hand-pushed tag still makes a
  draft.
