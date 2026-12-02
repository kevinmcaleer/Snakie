# Roles: student, maker, teacher

Snakie can be set up for a **student**, a **maker** or a **teacher**. A role is
optional and only changes defaults:

- what the Welcome tab suggests under "Then try" (`src/renderer/src/welcome/content/<role>.md`);
- the starting density: students and teachers start **comfortable** (bigger
  buttons for touch screens and projectors), makers start **compact**. A density
  picked in Settings always wins.

Nothing is hidden or switched off for any role. There is no "expert" role: an
expert is someone who skips the question.

## Choosing a role

- **Welcome tab:** "What brings you here?" under the start card. It folds to one
  line once a role is picked, or as soon as someone types in the editor or
  connects a board, so it never gets in the way. "Change" brings it back.
- **Settings → Appearance → What brings you here.**
- **Help → Choose who Snakie is set up for…** opens Welcome at the question.

The choice is remembered on that computer (`snakie.role.v1` in local storage).
Code can read it from one place: `getRole()` / `useRole()` in
`src/renderer/src/lib/role.ts`.

## For schools: the class bookmark

On locked-down Chromebooks a guest profile forgets everything, so asking every
time would be a nuisance. Put the role in the address instead:

```
https://app.snakie.org/?role=student
```

Opened from that bookmark, Snakie is set up for students every time, with no
question, even when nothing can be stored. The role also works next to a course
link or a class link:

```
https://app.snakie.org/?role=student#/learn/beginner/3
https://app.snakie.org/?course=kr:CODE&role=student
```

### No kit: start on the virtual board

Add `board=virtual` and every Run goes to the virtual board, with no "No board
found" question and the dashed blue Virtual badge showing, so thirty
Chromebooks start the same way:

```
https://app.snakie.org/?role=student&board=virtual
https://app.snakie.org/?role=student&board=virtual#/learn/beginner/1
```

A pupil who plugs in a Pico still gets it: a real board comes first. A course
can ask for the same thing itself with `board: virtual` in its `course.yml`
(for the whole course, or on one lesson; `board: any` leaves the choice to the
pupil). What the virtual board can and can't do is in Help, under "The virtual
board".

A role from a link is not remembered, so a teacher who tries their own class
link keeps their own role next time. The Welcome tab says "Set up for students
by your link" so it is clear where it came from. Settings shows the bookmark with
a Copy button.

A managed-policy setting (for IT to push the role to every machine) can follow
if schools ask for it.
