# Widget QA

Widget QA draws a widget, or a whole screen, through the kiosk's own renderer and checks what it draws. It is for people who build
widgets, widget packs and themes, and for the coding agent that helps them. It shows what overflows, overlaps, is cut off, is empty or
doesn't follow the theme, and it keeps a list of notes about what to fix.

The page is in debug mode only for now: turn it on in Settings > Diagnostics.

## Open it

In the Studio, choose **Widget QA** in the sidebar (it opens in its own window or tab). Or open `/?qa` on the app's server. The
address carries the page's whole state, so a copied link opens the same view. Parameters: `w` (widget), `canvas` (`sizes`, `screen`
or `free`), `panel`, `look`, `data`, `layout`, `page`, `spans` (exact spans) and `sizes=classic` (the old fixed list).

The Studio also has **Check in Widget QA** buttons, shown in debug mode: on a built-in widget on the Widgets page (in its More menu),
and on a theme or theme pack (the Theme page's Browse detail, and Marketplace > Installed). They open the page scoped to that widget
or Look. Widget packages and recipes are not listed on the page yet.

## The context bar

The bar sets what every canvas is drawn on.

- **Panel**: the screen's size and grid. It decides the real size of one cell, so a 2x1 frame is as large as it is on that screen.
  Pick one of your screens, or a preset size. The default is your active screen.
- **Look**: the theme the frames wear. The theme check only runs under a Look.
- **Data**: `fixtures` (the same sensors and demo streams every run), `stress` (long text and top values), or `live` (the server's
  own data).

## The four canvases

- **Sizes**: one widget at the sizes that suit the Panel. Each shape (a one-line strip, a tile, a wide strip, a column, a box, a roomy
  box) has a px target, projected onto the Panel's own cells, with the widget's default size and every size it has on your screens
  (marked "on <screen>"), each span once. On 156×42 cells that is a few distinct spans, not 1x1 to 3x1 as the same row. A size under the
  widget's minimum is greyed and not checked; a strip under 56 px tall that is wide enough for one line is checked against the one-line
  rules. **Classic sizes** (`sizes=classic`, `--classic`) is the old list: 1x1, 2x1, 3x1, 1x2, 2x2, 4x2, judged in whole cells.
- **Screen**: a screen layout's page, every widget in its zone, as the kiosk draws it.
- **Free**: one widget at any size. Drag the corner; hold Shift to snap to cells.
- **Surfaces**: the app's own surfaces under the worn Look: the page rail (every slot kind, and the one a kiosk draws), the alerts and banner, the action toast and the island in each state. They are the list's one "App surfaces" entry (`AppSurfaces`), which opens this canvas, and are checked once for the whole app, not per widget. A frame is `AppSurfaces@surface:<surface>:<span>`; a note on one is filed under `AppSurfaces` as `view:surface-<surface>`. Check all includes them. They have no repro command (`tools/qa/report.mjs` draws widgets and screens).

## Findings

Each canvas has one list of findings, with chips to show all, issues, flags or notes.

| Finding | What it means |
| --- | --- |
| Issue | Content pokes out of its zone, two pieces of text overlap, or content is cut off by a box that clips |
| Bleed | On Screen only: a widget paints across its zone's edge into a neighbour or off the page |
| Theme flag | A colour, font or frame that isn't the worn Look's, or text that doesn't read on its ground |
| Empty state | The frame draws "No data" or "Pick a data source" |
| Note | A request someone wrote for that frame |

A finding is one cause, not one per size: the same kind, element and edge at several sizes is one card ("9 px cut off at the bottom ·
1x1, 2x1, 3x1"). It says which edge and how far ("9 px cut off at the bottom", "6 px past the right edge") and names the element by
part, `CodingAgents › header.value` (the `data-part` names from the card down), with the DOM path after it. An element with no part is
its nearest named part and tag (`header > span`), marked unnamed. A finding can be accepted ("known, fine here"): it stays listed,
marked, and does not count toward the red dot; if its amount or edge changes it is new again. The dot is red only for an unaccepted
issue at a checked size, amber for a theme flag or a looks kind, and a note marker for an open note.

A widget names the direct children of its card body with `data-part`, from a short vocabulary (`body`, `list`, `media`, `empty`, then
`title`, `item`, `sub`, `time`, `name`, `axis`, `legend-item` as widgets need them) that stays outside the pack slots (`card`, `num`,
`label`, and so on): a pack may paint a slot, and a slot name on a new element would repaint it. `tests/widgets/parts.dom.test.tsx`
holds every built-in widget to it, with a list of the ones not yet named that only shrinks.

Frames are checked as they come into view, and the result is kept until the widget, size, Panel, Look or data changes.
**Check all** (`c`) checks every listed widget in the background and shows its progress.

## Notes

A note is a request on a frame (`n`), or on the widget as a whole. Write what is wrong or what it should do.

- **Edit** a note in its card; **Fixed** marks it done and **Reopen** undoes that; **Delete** removes it.
- **All widgets** (under the Notes chip) lists every open note on every widget.
- **Export notes** and **Import notes** are in the page's More (...) menu. Import merges a notes file in; a note it has replaces the
  one here.

Where notes are kept: in the app, in the data folder as `qa-notes.json`, so they belong to the install. Under `npm run dev` they are
the repository's `src/qa/data/notes.json`.

## Working with Claude

**Send to Claude** (`Shift+C`) sends a message with the page's context (its frames, findings, notes and a command that reads them
again) to a Claude Code session. **Copy** copies the same text, to paste into any agent: a click copies this widget, and its arrow offers **This widget** or **Everything** (every finding and note the page holds, by widget). The widget list's dot is red for an unaccepted issue, amber for a flag, and an open note shows as a marker beside it; hover a dot for the counts, and sort the list by most findings first.

To connect Claude Code to the app's server, once:

```
claude mcp add --transport http infopanel-qa http://127.0.0.1:3922/mcp
```

The server must be in debug mode, and Widget QA must be open and visible in a tab. The strip under the bar shows what Claude does as
it does it.

| Tool | What it does |
| --- | --- |
| `qa_inbox` | Reads what you sent with Send to Claude |
| `qa_open` | Moves the page to a widget or a layout's page, a canvas, Panel, Look and data |
| `qa_check` | Checks what the page shows, or starts Check all |
| `qa_findings` | Reads the findings, and Check all's progress |
| `qa_shot` | Returns the command that writes PNGs of the flagged frames |
| `qa_resolve` | Proposes that one of your notes is fixed, with a message |

Claude proposes; you confirm. `qa_resolve` only adds a proposal, shown on the note and in the strip. The note is marked fixed when you
press **Confirm**, and stays open if you press **Reject**. Claude doesn't edit your notes.

## Looks reads and the size matrix

Four more checks read how a frame looks rather than whether it breaks: **truncated** (visible text cut to fewer than four characters and
an ellipsis), **tiny** (text drawn under 10 px; a unit such as the "%" beside a number has a 7 px floor), **wasted** (a large card whose
content takes under half of it; a few widgets built for a thin slot are exempt) and **stacked** (two or more lines of text in a card
under 56 px tall). They are warnings. The page's list does not show them yet: they are read only on request, by
`window.__qa2.findings({ looks: true })` and by `tools/qa/report.mjs`, which lists them under each frame as `looks` and counts them in
its summary without counting the frame as wrong.

`node tools/qa/report.mjs --vite --matrix` (`npm run qa:matrix`) sweeps every widget and its views over four panels (1920x550, 1024x600,
600x1024 and the default 110 px cells) and counts the overflow kinds and the four reads per panel, widget and kind. It takes about 20
minutes, so it is not part of `npm run verify`. It exits 1 when a count is above the committed `tests/qa/matrix-baseline.json`, and
prints a hint to re-cut when one is below; `--matrix --cut` writes the baseline from the run.

## Keyboard

| Key | Does |
| --- | --- |
| `/` | Search the widget list |
| `j` / `k` | Next or previous widget in the list (the "App surfaces" entry is first: `k` on the first widget opens it) |
| `←` / `→` | Previous or next frame |
| `c` | Check all |
| `n` | A note on the selected frame (none selected: on the widget) |
| `Shift+C` | Send to Claude |
| `1` `2` `3` `4` | Sizes, Screen, Free, Surfaces |
| `Esc` | Clear the selection |

Keys do nothing while you type in a field, or while a modifier is held.

## Limits

- The page and its server endpoints are on in debug mode only. Until that changes, no install exposes them otherwise.
- One page receives Claude's commands: the most recent one open. Keep its tab visible, as a hidden tab may not draw.
- The Confirm step guards against accidents, not against a program on your computer. A local program that sends the same headers
  as the page can confirm a proposal too.
- Widget packages and recipes are not on the page yet.
