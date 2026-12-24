- **Publish to GitHub from the web app.** The project menu, Share project and the
  command palette on app.snakie.org can now put a whole project in a new public
  repository, using the GitHub sign-in Snakie already has (its own or the one
  connected to a kevsrobots account). The dialog lists every file that will go,
  skips what `.gitignore` names, leaves `secrets.py`-style files unticked (and
  adds them to `.gitignore`), and points at any line that looks like it holds a
  password. The folder is then linked to the repository, so Send changes and Get
  latest work in the Files panel. A publish that stops half way can be pressed
  again; a repository with anything in it is never overwritten.
- Send changes no longer ticks a new `secrets.py`, `.env` or key file by default,
  and new files the project's `.gitignore` names don't count as changes.
