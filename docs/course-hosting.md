# Where published courses live (#1426, epic #1421)

The course builder publishes the **pupil copy** of a course: the lessons up to the
flag that aren't hidden, their starter code and quizzes, and nothing else (no
teacher notes, no `answers/`, no hidden or later lessons). It is a zip of the
ordinary course folder (`course.yml` + one `.md` per lesson). Pupils never sign in
in any option: the app fetches the zip as a static file and keeps progress in the
browser.

## Comparison

| | kevsrobots.com (default) | GitHub | Zip only |
|---|---|---|---|
| Teacher needs | A kevsrobots account (existing sign-in, PKCE) | A GitHub account and a repository | Nothing |
| Pupil link | `kevsrobots.com/c/7KX2Q` (short, typeable) | `app.snakie.org/?course=https://raw.githubusercontent.com/…/course.zip` | None: the file itself |
| QR code | Small, scans from the back of a room | Larger (long URL) but scans | n/a |
| School firewall | Needs `app.snakie.org`, `www.kevsrobots.com`, `projects.kevsrobots.com` | Needs `app.snakie.org`, `raw.githubusercontent.com` (some schools block GitHub) | Works offline once the file is on the device |
| Updates | "Publish changes": same code, same link | Upload the zip again with the same name | Download again, replace the file |
| Visibility | Unlisted: anyone with the link | Public repo (or a gist) | Whoever can open the share |
| Cost to run | A few KB per course on projects-api storage | Free | Free |
| Status | Client built; **server API to build** | Works today | Works today |

Recommendation: **kevsrobots.com by default** (shortest link, sign-in only at
Publish, one account the suite already has), **GitHub** for makers and schools
that already use it, **zip** always available as the fallback for SharePoint and
network drives.

## The API the default needs (projects.kevsrobots.com)

```
PUT /api/courses/publish            (Bearer token, scope projects:write)
  multipart: zip=<course.zip>, title=<text>, code=<optional, from an earlier publish>
  200 → { "code": "7KX2Q", "url": "https://www.kevsrobots.com/c/7KX2Q" }
  Same code when the caller owns it → replaces the zip, link unchanged.

GET /api/courses/{code}/course.zip  (public, no auth, CORS for app.snakie.org)
  200 → the latest pupil zip (application/zip)

GET https://www.kevsrobots.com/c/{code}
  302 → https://app.snakie.org/?course=kr:{code}
```

Server checks worth having: the zip is under ~2 MB, has a `course.yml`, and holds
only `.yml`, `.md` and `.py` files; codes are 5 characters from an unambiguous
alphabet (no 0/O, 1/I). Until the endpoint exists the app answers a 404 with
"kevsrobots.com can't host courses yet" and offers the zip and GitHub instead.

The app side: `KevsrobotsClient.publishCourse` (`src/shared/kevsrobots-account.ts`),
`courseZipSource` (`src/renderer/src/lib/course-actions.ts`) and `CourseFromUrl`
(`?course=kr:CODE`, `?course=<https zip>`, `&lesson=N`).
