# Welcome tab content

The Welcome tab (#1391) is rendered from the markdown files in `content/`, so it
can change without a code change. `default.md` is shown until a role is chosen.

## What you can write

- Ordinary markdown: headings, paragraphs, **bold**, `code`, lists.
- A `> blockquote` is drawn as a card (the "Make a light blink" box).
- A list item that starts with a link is drawn as a "next step": the link on
  the first line, a short description on the next.
- `<!-- before-first-win -->` … `<!-- after-first-win -->` … `<!-- end -->`
  show one part until the user's first run reaches a board, and the other after.
- `<!-- roles -->` marks where the optional role choice goes.

## Action links

Links with a `snakie:` address do something inside Snakie. The list lives in
`src/renderer/src/lib/action-link.ts`; anything not on it is shown as plain text.

| Link | What it does |
| --- | --- |
| `snakie:run-starter` | Brings main.py to the front and runs it |
| `snakie:open-starter` | Brings main.py to the front |
| `snakie:connect` | Starts the Connect flow |
| `snakie:learn` / `snakie:learn/<course>` / `snakie:learn/<course>/<lesson>` | Opens the Learn panel (lesson numbers start at 1) |
| `snakie:workspace/<blocks\|code\|board\|robot>` | Switches workspace |
| `snakie:view/<files\|packages\|learn\|help>` | Opens a side panel |

Give a link the title `"button"` to draw it as the green button:
`[Run the blink program](snakie:run-starter "button")`.
