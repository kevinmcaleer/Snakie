# Where published courses live (#1426, epic #1421)

> **Decision (Kev, 2026-12-01): courses are not hosted on kevsrobots.com.**
> GitHub is the default place to publish, and a zip is always available. The
> kevsrobots.com upload API this spike proposed is **superseded** and was
> removed from the app. A kevsrobots.com "course player" page that loads a
> course straight from its GitHub zip has been suggested but not decided; the
> link shape below is kept so such a page can reuse it.

The course builder publishes the **pupil copy** of a course: the lessons up to the
flag that aren't hidden, their starter code and quizzes, and nothing else (no
teacher notes, no `answers/`, no hidden or later lessons). It is a zip of the
ordinary course folder (`course.yml` + one `.md` per lesson). Pupils never sign in:
the app fetches the zip as a static file and keeps progress in the browser.

## The two options

| | GitHub (default) | Zip only |
|---|---|---|
| Teacher needs | A GitHub account and a repository (or a gist) | Nothing |
| Pupil link | `app.snakie.org/?course=https://raw.githubusercontent.com/…/course.zip` | None: the file itself |
| QR code | Scans fine, shown on the projector view | n/a |
| School firewall | Needs `app.snakie.org` and `raw.githubusercontent.com` (some schools block GitHub: use the zip) | Works offline once the file is on the device |
| Updates | Upload the zip again with the same name: same link | Download again, replace the file |
| Cost to run | Free; nothing stored by Snakie or kevsrobots | Free |

## Why not host on kevsrobots.com

Hosting would give a shorter link and bring traffic to kevsrobots.com, but it
means storing, moderating and serving every teacher's course, plus an upload API
and accounts at publish time. GitHub already does storage, history and sharing
for free, and Snakie keeps "no code on kevsrobots" (code lives on GitHub).
The traffic benefit doesn't need hosting: a player page on kevsrobots.com could
load the same GitHub zip.

## Link shape (keep stable)

```
https://app.snakie.org/?course=<zip URL>[&lesson=N]
```

- `<zip URL>` is a `raw.githubusercontent.com` or `gist.githubusercontent.com`
  address; a `github.com/…/blob/…` link is turned into the raw one. Only
  `% & # ? +` and spaces are escaped, so the link stays readable.
- `lesson` is 1-based among the lessons pupils can see.
- The zip URL is the course's identity. Any other page (for example a future
  kevsrobots.com course player) can take the same `course=` value.

The app side: `courseZipSource` and `courseLinkForZip`
(`src/renderer/src/lib/course-actions.ts`), `CourseFromUrl`, and
`PublishCourseDialog`.
