# Sign-in: only when you share

Snakie never needs an account to write, run or save code. An account only
comes into it when someone chooses to send their work somewhere else. This
page lists every place Snakie asks for, or hints at, an account, so new ones
follow the same rules (#1395, epic #1389).

## The rules

1. **Only at the moment of sharing.** A sign-in prompt appears when the person
   picks a share or publish action, never on its own.
2. **Say what is sent, and to whom.** The prompt names the service and lists
   what goes there. Code is never sent to kevsrobots: it links to GitHub.
3. **No means no change.** Closing the prompt or saying "Not now" leaves the
   person exactly where they were, with nothing lost.
4. **Nothing account-shaped in a student's first session.** No sign-in
   control shows for a student until they are signed in.

## Every place, today

| Where | Service | When it appears | What it says is sent |
| --- | --- | --- | --- |
| Toolbar account button (`SuiteBar.tsx`) | kevsrobots | Not before a new user's first Run. Never for a signed-out student. Otherwise at the far right of the toolbar. | Its note: only needed to send wiring; code is never sent. |
| Share, "Project page on kevsrobots" (`ShareProjectDialog.tsx`) | kevsrobots | After choosing Share | The "What gets sent" list (wiring, parts, robot model, cover picture). Code stays on GitHub. |
| Electronics, Send to kevsrobots (`SendToKevsrobotsDialog.tsx`) | kevsrobots | After choosing Send to kevsrobots | The wiring diagram and its parts list. Code is never sent. "Not now" closes it. |
| Source Control, Publish to GitHub (`GitPublishDialog.tsx`) | GitHub (through the GitHub CLI) | After choosing Publish to GitHub | The repository it will create and the branch it will push. Snakie never sees the password or token. |
| Chat settings (`ChatSettings.tsx`) | AI providers, GitHub Copilot | Only inside the Chat panel's settings | Each key or sign-in is for that provider's chat only. |

The suite app switcher (`KrAppSwitcher.tsx`) opens other kevsrobots apps but
never asks anyone to sign in.

## Checks

- `test/signInAudit.test.ts` fails if a new file starts calling kevsrobots
  sign-in, or mounts the account button somewhere new. Add the place to the
  table above and to the test's list when it follows the rules.
- `e2e/first-win.spec.ts` opens Snakie as a new student and checks that no
  sign-in control shows before or after the first Run.
