# Sign-in only when publishing

Issue #1395, epic #1389. Snakie asks for an account only at the moment
someone chooses to share or publish. Writing code, running it, using the
virtual board, lessons, Electronics and Build never need one.

Rules for every prompt:

1. **It appears only after a share or publish action is chosen.** Nothing
   account-shaped sits in the chrome before then.
2. **It says what will be shared, and with whom.**
3. **Declining leaves you exactly where you were.** Not now / Close / Escape
   closes the dialog; nothing else changes.

## Every place that asks for, or hints at, an account

| Where | Account | When it appears | What and with whom |
| --- | --- | --- | --- |
| Toolbar account button (`SuiteBar.tsx`, `<kr-account>`) | kevsrobots | **Only when already signed in**, so you can see who you are and sign out. Signed out, there is no button at all. | Its note: used only to share to your kevsrobots projects; code is never sent. Its menu names the connected GitHub account, or offers to connect one. |
| Share sheet (`ShareProjectDialog.tsx`) | kevsrobots | After choosing Share project. | The "What gets sent" pills (wiring, parts list, robot model, cover picture, GitHub link), sent to kevsrobots.com with your name; a new page is a private draft only you can see until you publish it. |
| Send to kevsrobots (`SendToKevsrobotsDialog.tsx`) | kevsrobots | After choosing Send to kevsrobots in Electronics. | The wiring diagram, its parts list and your kevsrobots name, into the one project you pick, seen by whoever can see that project. Code is never sent. |
| Publish to GitHub (`GitPublishDialog.tsx`) | GitHub (via the GitHub CLI) | After choosing Publish to GitHub. | The project folder, to a repository under the signed-in GitHub account. "Who can see it" defaults to Private (only you and people you invite); Public is a deliberate second choice with a secrets check. Snakie never sees the GitHub password or token. |
| Chat settings (`ChatSettings.tsx`) | AI provider key, or GitHub Copilot sign-in | Only inside chat settings, which open only when you open the chat (desktop) and ask for its settings. | Your questions and any code you ask about go to the provider you choose; nothing is sent until you ask. |
| Send changes to GitHub (`GithubProject.tsx`), Send a part fix (`PartContribute.tsx`), Share a course (`PublishCourseDialog.tsx`) | kevsrobots with GitHub connected, or GitHub on this computer only | After choosing Send or Share. | The ticked files, the part detail or the course, to GitHub under the GitHub account the dialog names. Connecting GitHub saves it to the kevsrobots account, so the next computer only needs the kevsrobots sign-in. Signed out, Snakie stops after the sign-in to show who it will be sent as. |
| "Skip the GitHub sign-in next time" (`GithubSaveOffer.tsx`) | kevsrobots | Once, after a send with this computer's own GitHub sign-in. "No thanks" is remembered. | The GitHub account just used, saved to the kevsrobots account. |
| App switcher (`KrAppSwitcher`) | none | Always | Links to the other kevsrobots apps. Not account-shaped. |

## What a fresh session shows

A first open, or `app.snakie.org/?role=student`, shows no sign-in control and
no account icon. The `e2e/first-win.spec.ts` test checks this for the student
link.

## Adding a new prompt

Put it behind the action that needs it, list what is sent and who will see
it, make declining a no-op, and add a row to the table above.
