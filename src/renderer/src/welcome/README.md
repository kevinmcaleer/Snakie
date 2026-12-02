# Welcome tab content

The Welcome tab (#1391) is rendered from the markdown files in `content/`, so it
can change without a code change. `default.md` is the page; `student.md`,
`maker.md` and `teacher.md` replace the part below the role choice.

## What you can write

- Ordinary markdown: headings, paragraphs, **bold**, `code`, lists.
- A `> blockquote` is drawn as a card (the "Make a light blink" box).
- A list item that starts with a link is drawn as a "next step": the link on
  the first line, a short description on the next.
- `<!-- before-first-win -->` … `<!-- after-first-win -->` … `<!-- end -->`
  show one part until the user's first run reaches a board, and the other after.
- `<!-- roles -->` marks where the optional role choice goes. Below it, a role
  (student, maker, teacher) shows `content/<role>.md` instead: a role file holds
  only that part, so the start card stays the same for everyone. See
  [`docs/roles.md`](../../../../docs/roles.md).

## Action links

Links with a `snakie:` address do something inside Snakie: run the starter,
open an example, connect a board, open a lesson. The full list, and what a
course from outside Snakie may use, is in
[`docs/action-links.md`](../../../../docs/action-links.md).

Give a link the title `"button"` to draw it as the green button:
`[Run the blink program](snakie:run-starter "button")`.
