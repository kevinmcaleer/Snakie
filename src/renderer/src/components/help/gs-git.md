Keep your project on GitHub, and its history, with the Source control panel.

## On app.snakie.org

Open **Source control** in the activity bar.

- **Not on GitHub yet?** Press **Publish to GitHub**, or **Open from GitHub** to
  work on a project that is already there.
- **Send changes** puts your edits on GitHub. **Get latest** brings in anything
  new. **View on GitHub** opens the project's page.
- The number on the icon is how many files you've changed since GitHub. The
  panel lists them: press one to open it.

The rest of this page is about the desktop app, which uses Git on your computer.

## Point it at your project

Open **Source Control** in the activity bar. It follows your working folder
(the one open in Local files). If the folder isn't a Git repository yet, hit
**Initialise Repository**. Snakie confirms first, then creates the repository
and — only if the folder doesn't already have one — a starter `.gitignore` that
keeps `__pycache__`, `.DS_Store` and `.bak` files out of your history while
leaving your code, `robot.yml`, URDF models and their `meshes/` tracked.

Nothing is committed for you: every file turns up under **Untracked** so you
can see exactly what's about to go into the first commit. Until you make it,
the branch chip reads **no commits yet** — the branch is just a name so far.

## The everyday loop

1. Edit and save files — changes appear grouped as **Staged**, **Changes** and
   **Untracked**.
2. Click a file to see its **diff**; use **Stage** / **Unstage** to choose what
   goes into the commit (or let commit stage everything).
3. Type a **commit message** and hit **Commit** (it stages all changes and
   commits when nothing is staged yet).
4. **Push** and **Pull** sync with the remote; the **↑ / ↓ counts** show how
   many commits you're ahead/behind.

**Discard changes** on a file restores it to the last commit — handy when an
experiment goes sideways (that's rather the point of version control).

## Branches

The **branch dropdown** switches branches; pick an existing one or create a new
branch to try an idea without touching your working code.

## Tips

- The status bar shows a **⎇ changed-file count** for the working folder at a
  glance.
- Commit small and often — "got the servo sweeping" is a great commit message.
- Files on the **board** aren't versioned; keep your source local (use file
  sync to push it to the board) so Git sees every change.
