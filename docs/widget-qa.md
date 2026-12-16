# Widget QA

Widget QA draws a widget, or a whole screen, through the kiosk's own renderer and checks what it draws. It is for people who build
widgets, widget packs and themes, and for the coding agent that helps them. It shows what overflows, overlaps, is cut off, is empty or
doesn't follow the theme, and it keeps a list of notes about what to fix.

The page is in debug mode only for now: turn it on in Settings > Diagnostics.

## Open it

In Settings > Diagnostics, press **Open** on **Widget QA** (or choose **Check in Widget QA** on a widget or a Look in the Studio). Widget QA always opens in your
browser, never in a window of the app: from the desktop app it goes to the system browser, and from a browser tab it reuses the tab it
opened before. Or open `/?qa` on the app's server. The
address carries the page's whole state, so a copied link opens the same view. Parameters: `w` (widget), `canvas` (`sizes`, `screen`
or `free`), `panel`, `look`, `data`, `layout`, `page`, `spans` (exact spans) and `sizes=classic` (the old fixed list).

The Studio also has **Check in Widget QA** buttons, shown in debug mode: on a built-in widget on the Widgets page (in its More menu),
and on a theme or theme pack (the Theme page's Browse detail, and Marketplace > Installed). They open the page scoped to that widget
or Look. The page's list also holds the widget packages, recipes and code widgets the server has.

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
  rules. The header over the frames says which rule picked them, and its **Classic sizes** switch (`sizes=classic`, `--classic`) is the old list: 1x1, 2x1, 3x1, 1x2, 2x2, 4x2, judged in whole cells.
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

A note is a request on a frame (`n`), or on the widget as a whole. Write what is wrong or what it should do. A frame holds several
notes: `n` writes the frame's note (or opens it again), and **Another note…** under the list writes one more beside it, each with its
own text, anchor, markup, pictures and tweak, and each is edited, fixed and proposed fixed on its own. In the notes file the first is under the frame's key (`2x1`), the next ones under the key and
`~2`, `~3` (`2x1~2`); an app or importer from before this refuses such a file rather than drop a note.

- **Edit** a note in its card; **Fixed** marks it done and **Reopen** undoes that; **Delete** removes it.
- **All widgets** (under the Notes chip) lists every open note on every widget.
- **Export notes** and **Import notes** are in the page's More (...) menu. Import merges a notes file in; a note it has replaces the
  one here.

Where notes are kept: in the app, in the data folder as `qa-notes.json`, so they belong to the install. Under `npm run dev` they are
the repository's `src/qa/data/notes.json`, and their pictures are in `src/qa/data/images`. Run the server the dev page forwards to with
`npm run dev:server` (in place of `npm start`): it starts in debug mode with those two as its notes and pictures, so the agent's
`qa_inbox` reads the dev page's notes and pictures, `qa_resolve` proposes on them, and **Confirm** marks the note fixed in that
file. A server started another way keeps its own notes and cannot see the dev page's. The dev page forwards to port 3922; with the desktop app installed
and running there, start the server on another port (`PORT=3931 npm run dev:server`) and the dev page with the same port
(`DASHBOARD_PORT=3931 npm run dev`).

### Pick, mark up, add pictures

A note can say exactly where, and show it.

- **Pick** (`p`, or the Pick button in the frame's inspector) outlines the part under the pointer in any frame, with its name and
  size. A click or Enter picks it; the arrow keys move to the parent (↑), the first child (↓) and the siblings (← →), passing over
  parts that are hidden or have no size; Esc leaves. Off every frame there is no outline, and Enter picks nothing; a click on
  something drawn over a frame (a menu, a toast) is not a pick of what it covers.
  The inspector lists the picked element: its part name, its box in the frame, font, weight, colour (with the Look token it resolves
  to, if it is one), padding and gap. Under `npm run dev` it also gives the element's source, `<file>:<line>`, which the dev server
  stamps on a widget's elements as `data-src`. A build never has it (the build check fails if one does), so the inspector says
  "none" there.
- **Anchor.** A note written while an element is picked in the same frame is anchored to it: the note keeps the part's name, its box
  as fractions of the frame, those styles and the source when there is one. The note editor says so, and **Remove anchor** writes the
  note without it.
- **Mark up.** While you write a note on a frame, **Draw a box** and **Draw an arrow** let you drag on that frame. Each is kept as
  fractions of the frame, so it redraws at any zoom (the next time you write the note, it is on the frame again). With the shape
  focused, the arrow keys move it, and Shift with them resizes the box or moves the arrow's head. When the note is saved and a picture
  of the frame can be taken (the desktop app on Windows, for a tab in your browser too, or `npm run dev`), the frame with the
  markup drawn on it is kept as the note's **before** picture. Where no picture can be taken (macOS, Linux, a server with no capture window), the note keeps the coordinates and its card says no image was taken.
- **Pictures.** Paste or drop pictures on the note editor, or choose them with **Add image…**: a sketch, another app's screenshot. A
  note holds up to four. They are kept as the pictures of the agent's proofs are (see Pictures and proof), shown on the note's card,
  and removed with their ✕ in the editor.
- **Export and import** carry the pictures a note holds: the exported file has them, as base64 text, under a `$images` key, and an
  import stores them first. An export with no pictures is as it was.

A note is still its text alone when it holds none of this, and an older notes file loads as it is.

## Working with the agent

**Send to agent** (`Shift+C`) sends a message with the page's context (its frames, findings, notes and a command that reads them
again) to an agent session. **Copy** copies the same text, to paste into any agent: a click copies this widget, and its arrow offers **This widget** or **Everything** (every finding and note the page holds, by widget). The Findings list shows one card per cause: the same cut-off at several sizes is one card, with the element named by part, its DOM path under it and a button for each size (it selects that frame). **Accept** ("known, fine here", with an optional reason) writes an `accept:` entry into the notes for each size it is at; an accepted cause leaves the red dot and the Issues count and sits under the **Accepted** chip until you **Reopen** it, and a cause that has changed since (another edge or amount) is new again. A proposal from the agent shows the proof it came with: the diff's line and a picture of each frame after the fix. The widget list's dot is red for an unaccepted issue, amber for a flag, and an open note shows as a marker beside it; hover a dot for the counts, and sort the list by most findings first. While Check all runs the list keeps the order it had when the run started (and so does the widget shown when the address names none), and it is sorted again when the run ends.

To connect an agent to the app's server, once, add it to the agent's MCP config (the Agent screen shows this with your address, with a
Copy button):

```json
{ "mcpServers": { "infopanel-qa": { "type": "http", "url": "http://127.0.0.1:3922/mcp" } } }
```

Claude Code: `claude mcp add --transport http infopanel-qa http://127.0.0.1:3922/mcp`

The server must be in debug mode. On Windows the desktop app keeps a hidden capture window for the agent, never shown: if no Widget QA tab is open, the agent's commands
run in it. A hidden window that sits unused for ten minutes goes to sleep to save power, and wakes on the agent's next call. A tab
works too: an open tab gets the agent's commands before the window does, and must stay visible, as a hidden tab may not draw. A tab can't
take a picture itself, so the app takes it in its hidden capture window, as the tab shows the frame (see Pictures and proof). The strip under
the bar shows what the agent does as it does it.

| Tool | What it does |
| --- | --- |
| `qa_inbox` | Reads what you sent with Send to agent, and for the notes in it that have them, each note's anchor (part, box, styles, source), markup, before picture and reference pictures, as text and image content |
| `qa_open` | Moves the page to a widget or a layout's page, a canvas, Panel, Look and data |
| `qa_check` | Checks what the page shows, or starts Check all |
| `qa_findings` | Reads the findings, and Check all's progress; under `npm run dev`, `changedSinceReload`: what Vite's last reload of a shown widget changed |
| `qa_shot` | Returns pictures of the frames it names, or of the flagged ones, with the command that writes them as PNGs |
| `qa_resolve` | Proposes that one of your notes is fixed, with a message and proof; a later note on a size is named by its key (`2x1~2`) |

The agent proposes; you confirm. `qa_resolve` only adds a proposal, shown on the note and in the strip. The note is marked fixed when you
press **Confirm**, and stays open if you press **Reject**. Agent doesn't edit your notes.

### Pictures and proof

`qa_shot` sends the agent a picture of each frame, scaled down so several fit in one answer, with the frame's size and how the picture
was taken:

- **native**: the desktop app's hidden capture window on Windows takes the frame as the Studio draws it. For a tab in your browser the
  window does it too: the app opens the window (hidden) or wakes it, brings it to the tab's address (widget, canvas, Panel, Look,
  data) and the frame's tweaks, and takes the frame there. Agent still drives the tab, and a proof's changes are read on the tab,
  before and after; only the picture is the window's. Data other than the window's loads the window's page again first, which
  takes a few seconds.
- **playwright**: under `npm run dev`, the dev server draws the page's address again in a headless browser and takes the frame
  there. That copy has what the address carries, and the frame's tweaks, which the page sends with it.
- Anywhere else (macOS, Linux, a server with no capture window) there is no picture, and the agent is told why. The command that writes the
  same frames as PNGs (`report.mjs --shots`) comes with every answer.

A picture has none of the page's own marks on it: the frame's pin, outline and label, the pick outline and the markup layer are off while it is taken.

The two ways differ by a few per cent of pixels on their own, so compare pictures taken the same way.

When the agent proposes a note fixed, the page adds proof: a picture of each frame the note is on, taken as the proposal arrives, and
a line on what changed since the page first showed the agent those frames (findings gone and new, and each named part's size, font and
colour). Without a way to take pictures, the proof says why and still has the changes.

Pictures are kept as files named by their content: in the app's data folder (`qa-images`) in the app, and in `src/qa/data/images`
under `npm run dev`, which Git ignores. A picture is a PNG of at most 1920 px on its long edge and 1 MB, and a note holds at most four
reference pictures. A frame captured larger than that (a wide frame on a scaled screen is over 1920 px) is scaled down to fit, keeping
its shape, and the proof says by how much. The folder holds 50 MB: from 40 MB the page warns, and a new picture that would pass 50 MB
first removes the oldest pictures that no note and no waiting proposal names. It is refused only when every picture kept is held; then
delete notes you are done with, or reject proposals, and try again. Under `npm run dev` the folder knows your notes file only, not
the app's proposals: a waiting proof's picture can be evicted under `npm run dev` once the folder is full.

A capture takes up to a minute (the dev path starts a browser and loads the page for each frame). When the time runs out, `qa_shot`
and the proof return the frames they have and say why each of the others was left out.

Pictures of what the page shows leave the machine: with data `live`, or with web-page widgets, a picture can hold your calendar, your
agent sessions or a signed-in page. `qa_shot` hands it to the agent as image content, and a proof's pictures stay in the data folder until
they are removed as above. The page, and a window the app opens for the agent, start on fixtures data: live content is in a picture only after `data=live`
is chosen, by you or by the agent's `qa_open`.

## Tweaks and watch mode

**Tweak** is for a change you want rather than a bug. Pick an element, and the Tweak panel under the picked element offers its font
size, font weight, padding (all sides or each side), gap, colour and **Hide**, and nothing else. The colour choices are the tokens
the worn Look sets on that element (Text, Muted text, Accent, Danger), never a free colour. **The Look's own** takes a colour tweak off again: the element wears the Look's colour, and the diff and the note leave it out. A change draws on that frame only, as
an inline style the checks do not read: a frame with a tweak on it keeps the findings it had, and is checked again once the tweaks are
put back. **Discard** puts everything back, on every size and canvas.

**Save as a note** turns the tweaks into a note on that frame's size with the diff in words (`value: font-size 14 → 18 px; header: gap 4 →
2 px; unit: hidden`) and says it is the result you want drawn on the frame, not CSS to paste: the agent builds it in the widget's own tokens
and settings. The note keeps the changes as its `tweak` field (`changes`, and the names of its `before` and `after` pictures), and
Send to agent carries the note's text with it. A tweak saved on a size that has notes is a note of its own beside them. Taking the pictures needs a capture path (see Pictures and proof). Every path takes both: the `after` with the tweaks drawn, then the
`before` once they are put back. Under `npm run dev` the capture is a second copy of the page, and the frame's tweaks are carried to it and
drawn there before the picture. A page with no capture path keeps neither, and says so.

**Watch mode** is for `npm run dev`. When Vite reloads the files of a widget whose frames are shown, the page checks those frames
again and compares them with how they were before the reload: findings gone and new, and each named part's box, font and colour. The
strip under the bar shows it in one line (`CodingAgents reloaded (cards.tsx): 1 finding gone · … · no new findings`), and `qa_findings`
returns it as `changedSinceReload` (and adds it to the text), so the agent sees what its edit did in one call. The state before is kept
in the tab's session storage, so it survives a reload that draws the page anew. It tells the last reload only, and nothing for a
widget that is not shown.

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
| `p` | Pick an element in a frame; Esc leaves |
| `Shift+C` | Send to agent |
| `1` `2` `3` `4` | Sizes, Screen, Free, Surfaces |
| `Esc` | Clear the selection |

Keys do nothing while you type in a field, or while a modifier is held.

## Limits

- The page and its server endpoints are on in debug mode only. Until that changes, no install exposes them otherwise.
- One page receives each of the agent's commands, pictures and proof included: the most recent tab open, or the hidden capture window only when
  no tab is. A picture is always of the page the agent is driving: a tab's is taken in the window brought to that tab's state, which
  moves the window to it. Keep a tab visible, as a hidden tab may not draw.
- Pictures are taken on Windows only (the app's hidden capture window, for itself or for a tab in your browser) and under `npm run dev`. On macOS and
  Linux Widget QA is a browser tab, with no pictures: run the repro command.
- The server's endpoints answer only pages of the server itself, on its own port (or the Vite dev server's, which forwards to it),
  and only from this computer. Any program on this computer can still call `/mcp`, which has no password; that is acceptable for a
  debug tool, and is why it is on in debug mode only.
- The Confirm step guards against accidents, not against a program on your computer. A local program that sends the same headers
  as the page can confirm a proposal too.
