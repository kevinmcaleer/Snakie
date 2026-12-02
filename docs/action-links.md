# Action links

Snakie's own markdown (the Welcome tab and the lessons) can hold links that do
something inside Snakie instead of opening a web page. They are ordinary
markdown links with a `snakie:` address:

```markdown
[Run the blink program](snakie:run-starter "button")
[Fade the LED](snakie:open-example/fade)
[Connect a board](snakie:connect)
```

A link is drawn in green, because pressing it does something. Give it the
title `"button"` to draw it as the green button instead of a text link. The
title is only a style hint and is never shown.

The parser is `src/renderer/src/lib/action-link.ts` (unit tested in
`test/actionLink.test.ts`). Anything it doesn't know (a typo, an unknown
example, a command that isn't on the list, `javascript:`) is shown as the
link's words in plain text.

## The links

| Link | What it does |
| --- | --- |
| `snakie:run-starter` | Brings main.py to the front and runs it (on the virtual board when no board is plugged in) |
| `snakie:open-starter` | Brings main.py to the front |
| `snakie:open-example/<id>` | Opens one of Snakie's examples in a new tab |
| `snakie:connect` | Starts the same Connect flow as the Connect button |
| `snakie:virtual-board` | Switches to the virtual board, leaving a real board if one is connected; later Runs go there with no question |
| `snakie:learn` | Opens the Learn panel |
| `snakie:learn/<course>` / `snakie:learn/<course>/<lesson>` | Opens a course, at a lesson (numbers start at 1) |
| `snakie:workspace/<blocks\|code\|board\|robot>` | Switches workspace |
| `snakie:view/<files\|packages\|learn\|help>` | Opens a side panel |
| `snakie:instruments` | Opens the instrument catalogue |
| `snakie:command/<id>` | Runs an application-menu command (below) |

### Examples

The examples live in `src/renderer/src/examples/`, one `.py` file each; the
file name without `.py` is the id: `blink`, `button`, `fade`, `temperature`.
Add a file there to add an example.

### Commands

`snakie:command/<id>` uses the same command ids as the application menu
(`src/shared/menu-commands.ts`), so a link and a menu item always do the same
thing. Only commands that open or show something can be linked:

`file.new`, `device.connect`, `device.useVirtual`, `tools.flasher`, `tools.boardFinder`,
`tools.partsCatalog`, `tools.spriteEditor`, `tools.find`, `tools.settings`,
`help.shortcuts`, `help.snakieHelp`, `help.whatsNew`, `help.welcome`,
`help.chooseRole`,
`workspace.show.<blocks|code|board|robot>` and
`view.density.<comfortable|compact>`.

Run, Stop, Save, Close, Disconnect, Reset and Sync can't be linked.

## Markdown from outside Snakie

A course that ships inside Snakie, and the Welcome tab, can use every link
above. A course that came from anywhere else (a class link, a teacher's own
course) can still open things, but not run code or change a setting. For
that markdown, `snakie:run-starter` and `snakie:command/view.density.*` are
shown as plain text.

Markdown that isn't a lesson or the Welcome tab, like part help and community
parts, doesn't get action links at all: a `snakie:` link there is removed like
any other unknown address.
