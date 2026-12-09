# The Widget QA page

The Widget QA page draws every widget the app has, at a set of sizes and in each of its views and layouts, through the kiosk's own
renderer. By default it draws from fixture sensors and demo streams, so it looks the same on every run. It checks each frame as it
settles:

- **Issues**: something that overflows, overlaps or is cut off.
- **Empty**: the frame draws its empty state ("No data", "Pick a data source").
- **Theme flags**: text that doesn't read on its ground (under every Look), and under a worn Look, colours and fonts that aren't the Look's.

It is the reference for what a widget looks like, and the place to work on one.

Open it at `/?widget-qa` (or `/widget-qa`) on a Vite dev server (`npm run dev`), or on the dashboard server in debug mode
(`DASHBOARD_DEBUG=1`, or Settings › Diagnostics). The `?` in its top bar lists every control. Each control's tooltip names its URL
parameter, and the URL carries every setting, so a copied link opens exactly the same view.

## What it draws

- **Every built-in widget**, by category: the widget folders in `src/widgets/` and the group widgets in `src/widgets/registry/`.
  The page reads the registry, so a new widget shows up once `npm run widgets:gen` has run.
- **The merged-away widgets**, drawn the way their old placements migrate, in a group of their own.
- **Widget packages, recipes and code widgets** the server holds: installed packages, and a folder loaded under
  Marketplace › Developer. They come after the built-ins in their own sections, drawn by the kiosk's runtime from the server's data.
  `module=plugin.<publisher>.<name>` draws one alone. A Vite dev server or a fresh scratch server holds none.
- **The app's own surfaces**: the page rail, alerts, island, header and toasts.

### The demo data

Each built-in widget draws content from the fixture data:

- the sensor snapshot in `src/widgets/__fixtures__/` (`snapshot.json`, with `extra.json` over it),
- the demo streams in `src/widgets/widget-qa/demo-streams.ts`: OBS, chat, audio, Wave Link, the Stream Deck, the coding agents and
  the calendar,
- the demo settings in `src/widgets/widget-qa/demo-settings.ts`: a sensor, a host, a place, an FPS source.

`tests/e2e/widget-qa-parity.spec.ts` fails when any widget draws its empty state on the page, or draws nothing. A widget that needs
data the fixtures lack gets it there: a sensor in `extra.json`, a stream payload in `demo-streams.ts`, or a setting in
`demo-settings.ts`. Don't change the widget to hide its empty state.

A widget that draws an empty state in its own layout, not through `Empty`, marks it with `EmptyBox` or `useEmptyMark()` (from
`src/widgets/kit.ts`). The mark is only set on the QA page, so the kiosk's markup doesn't change.

## Working on one widget

1. **Focus it.** Use the widget's Focus button (`focus=<Id>`). The page then draws that widget alone: a strip steps its frame
   through the sizes, and its Skins and Surfaces galleries sit under its frames. Esc leaves focus mode.
2. **Change its settings, for it alone.** Select the widget (its title, or any of its frames). The inspector's Settings rows are
   editors, and a change writes that widget's own value (`ws=`). Only its frames redraw; every other widget keeps the page's settings.
   A row you set is drawn in the accent colour, and its × puts it back.
3. **Change its data, for it alone.** The inspector's Data control (`wdata=`):
   - **Page's**: whatever the page draws from.
   - **Empty**: no sensors and no demo settings, to see its empty states.
   - **Stress**: the stress sensors (long text, top values). This only changes the widget's sensors, not the page's demo streams,
     and it doesn't reload the page.
4. **Try any size.** In focus mode, Free size adds a frame you resize by dragging its corner (`free=<w>x<h>`, in px). Hold Shift to
   snap to the grid's cells.
5. **Read what it found.** Each frame's caption has badges: red for issues, grey for empty, amber for theme flags. Selecting a frame
   lists them in the inspector. Wear a Look (`look=<id>`) to run the theme check.

Examples:

- `?widget-qa&focus=FpsMonitor&ws={"FpsMonitor":{"fpsSource":"auto"}}` (URL-encode the JSON) shows FPS Monitor's "Pick a data source"
  state. The demo settings pick PresentMon, because the fixtures hold both RTSS and PresentMon.
- `?widget-qa&focus=Weather&wdata=Weather:empty` shows the Weather widget with no data.

## Working on it with Claude (or another coding agent)

An agent can't see the page, so give it text and pictures.

- **From the page:** use Copy for Claude on a frame, a widget or the whole page, and paste the result into the prompt. Each frame's
  block gives:
  - its name and what it is drawn in (the widget's own settings and data included),
  - a link to it, and the widget's files,
  - its size and settings,
  - its issues, empty state, theme flags and note,
  - a `Reproduce:` command that reads the same frame again.
- **From the terminal:** `npm run qa:widget -- <Id>` starts a Vite dev server, so it needs no build and no Rust toolchain. It reads
  every frame of the widget and writes the following to `.cache/qa/<Id>/`, then prints `report.md`:
  - `report.md`: the Copy for Claude text,
  - `report.json`: the same report as JSON,
  - `shots/`: a PNG of each frame.

  Report flags pass through:

  ```
  npm run qa:widget -- FpsMonitor
  npm run qa:widget -- FpsMonitor --look theme.f3nn3x.cyberspec/crimson
  npm run qa:widget -- FpsMonitor --ws '{"FpsMonitor":{"fpsSource":"auto"}}' --wdata FpsMonitor:empty
  npm run qa:widget -- FpsMonitor --focus FpsMonitor --free 300x200
  npm run qa:widget -- FpsMonitor --fail-on issues,empty
  ```

  `--server` reads from a scratch debug server instead. That needs `npm run build` and the debug ips-server, and it is the only way
  to draw widget packages and theme packages.

The loop to give an agent:

1. Run `npm run qa:widget -- <Id>`.
2. Read `.cache/qa/<Id>/report.md` and look at the shots it lists.
3. Change the widget in the files the report names.
4. Run it again until the report is clean and the shots look right. Then run the unit tests and `npm run verify`.

For a redesign, write the requests as notes (in the inspector, saved to `src/widgets/widget-qa/notes.json`).
`npm run qa:report -- --notes --md` prints the open ones, each with the command that reads its frame. The agent works through them,
then marks each one fixed.

The page's console (`window.__qa.help()`) has the same tools for a browser-driving agent:

| Call | What it does |
| --- | --- |
| `report(filter)` and `markdown(filter)` | read every frame and return the report (JSON, or as Copy for Claude text) |
| `focus(id)` | focus one widget |
| `own(id, patch)` | set one widget's own settings |
| `data(id, data)` | set one widget's own data |
| `free(size)` | add the free-size frame at that size in px |
| `select(frame)` | select a frame and open it in the inspector |

## The report

`npm run qa:report` reads the page the way `qa:widget` does, for any set of widgets. Run it with `--help` for the flags:

- `--module`, `--spans` and `--look` pick what to read,
- `--md` prints the Copy for Claude text instead of JSON,
- `--shots` and `--shots-all` write screenshots,
- `--out <dir>` also writes `report.json` and `report.md` to a folder,
- `--fail-on issues,flags,empty,notes` exits 1 when a frame has one of them,
- `--vite` uses a Vite dev server instead of a scratch debug server.
