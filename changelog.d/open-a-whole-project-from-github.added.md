- **Open a whole project from GitHub.** Project menu, Welcome-empty Files
  panel and palette gain **Open from GitHub…**: paste any GitHub link (repo,
  `tree/…` folder, `blob/…` file, `.git` URL), see the project, and get your
  own copy. On the web the copy lives in browser storage (OPFS,
  `GitHub/<owner>/<name>`), on the desktop in `<userData>/GitHub/<owner>/<name>`
  (or a folder you choose); the desktop uses a real `git clone` when Git is
  installed. Downloads record the base commit and every file's git blob hash
  in `.snakie/github.json` (clones in `.git/snakie-github.json`), which a new
  card at the top of the Files panel uses for **Get latest** (never
  overwrites your changes) and **Send changes…** (straight onto the branch
  when you may push and nobody else has; otherwise a fork, a branch and a
  pull request). `app.snakie.org/?repo=owner/name` (and `snakie://open?repo=…`)
  opens a whole repo after asking; **Share a link** copies it and an
  "Open in Snakie" README badge (`/open-in-snakie.svg`). Pure logic in
  `src/shared/github-repo.ts`.
