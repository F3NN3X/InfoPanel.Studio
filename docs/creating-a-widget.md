# Creating a widget

This is the path from an idea to a widget that works at every size under every theme, in the order to do it. It links to the
references rather than repeating them:

- [Theming: the token contract](theming.md): the colours a widget reads, and the rules for authors.
- [Widget catalog › Adding a new module](module-catalog.md#adding-a-new-module) and
  [The widget shell](module-catalog.md#the-widget-shell): the built-in widgets' registry and shell.
- [Writing widgets](../widgets/README.md): the walkthrough for widget packages, tiers, connectors and panel design.
- [Package format](package-format.md): `widget.json`, grants, signatures.
- The widget packages repository's `AGENTS.md` ([F3NN3X/infopanel-plugins](https://github.com/F3NN3X/infopanel-plugins)): the
  rules for its scripted widget packages and what the app has taught us.

## 1. Built-in or package?

| The widget | Make it | Where |
| --- | --- | --- |
| Reads this PC's sensors (InfoPanel, HWiNFO, LibreHardwareMonitor) or the app's own data, and every user should have it | a **built-in widget** (React, in this repository) | `src/widgets/<kebab-id>/` |
| Shows a service or server of yours (Proxmox, a NAS, a media server, an API) | a **widget package** with a script and `sources` or a connector | infopanel-plugins, `plugins/<name>/` |
| A layout of the app's own blocks over existing data, no code | a **recipe** package (built on the Widgets page and exported) | a package |

When in doubt, make a package. It ships and updates on its own, runs in a sandbox, and can't break the app. A built-in widget
is for the core library: hardware, media, audio, streaming and the app's own data.

Both kinds draw into the same card, so the theming rules in section 4 apply to both.

## 2. A built-in widget, step by step

### The folder

```
src/widgets/<kebab-id>/
  meta.ts          the catalog entry: pure data (id, name, category, icon, prefixes, sizes, description, views)
  widget.ts        defineWidget({ meta, inspector, settings, render }): what the registry needs; the component loads on its own
  <Name>.tsx       the component: <Widget {...shell(p)}> over the flat data it receives
  README.md        the sections What it shows, Data it needs, Options, Presets (in that order)
  presets.ts       optional: the widget's presets
  controls.tsx     optional: studio-only controls in its inspector
  widget.json      generated: don't edit (npm run widgets:gen writes it from meta.ts)
```

`src/widgets/uptime/` is a small complete one to copy: one reading, four layouts, one setting.

### meta.ts

```ts
import type { WidgetMeta } from "../core/types";

export const meta: WidgetMeta = {
  id: "Uptime",                                     // PascalCase; the stored id, never changed once shipped
  name: "Uptime",                                   // the picker's title
  category: "System",                               // System, Hardware, Storage, Network, Media, Audio, Info, Gaming, Generic, Streaming
  icon: "timer",                                    // a Material Symbols name (drawn with lucide)
  prefixes: ["plugins.system-info-plugin.uptime."], // the sensor key prefixes it reads: no data under them, no widget drawn
  defaultSize: [2, 1],                              // grid cells
  minSize: [1, 1],
  blurb: "Time since boot",
  tags: "boot time",
  description: "Time since boot as days / hours / minutes / seconds.",
};
```

A widget with several layouts of the same data declares `views` (and `viewKey`, if its stored key isn't `view`). Each view is
a frame of its own on the Widget QA page and in the audit.

### widget.ts

```ts
import type { ModuleSettings } from "@/modules/types";
import { CARD, defineWidget } from "../define";
import { boolOf, boolSetting } from "../shared/settings-kit";
import type { UptimeProps } from "./Uptime";
import { meta } from "./meta";

export default defineWidget({
  meta,
  inspector: { header: "yes", compact: CARD, noData: true },
  settings: [boolSetting("showSeconds", "Seconds", true, { group: "Time" })],
  render: {
    load: () => import("./Uptime"),
    toProps: (s: ModuleSettings): Partial<UptimeProps> => ({ showSeconds: boolOf(s.showSeconds) }),
  },
});
```

- `settings` are the widget's own options. They come after the standard block every widget gets (preset, layout, surface,
  title, icon, accent, background, size, spacing, type, border, effects, Look). Build them with `src/widgets/shared/settings-kit.ts`.
- `inspector` says how the inspector treats the widget (`src/widgets/registry/inspector-meta.ts`). Copy it from a widget like
  yours.
- `render.toProps` maps the stored settings to the component's props. The component is its own chunk, loaded on demand.
- Leave out `migrations` and `sample` for a built-in: they stay central. The sample data the QA page and the tests use is
  `src/widgets/__fixtures__/snapshot.json`; add your keys there.

### The component

```tsx
import { Widget, shell, get, num, Num, useIpTag, type ShellProps } from "../kit";

export default function Uptime(p: UptimeProps) {
  const tag = useIpTag();
  const days = num(get(p.data, "plugins.system-info-plugin.uptime.days"));
  return (
    <Widget {...shell(p)} title={p.title ?? "Uptime"} icon="timer"
      compact={{ label: "Uptime", value: `${days}d`, kind: "value" }}>
      {({ size, w, h }) => (
        <Num ip={tag("plugins.system-info-plugin.uptime.days")} className="text-2xl font-semibold">{days}d</Num>
      )}
    </Widget>
  );
}
```

- **`<Widget {...shell(p)}>` is the card.** It measures the zone and passes `{ size, shape, w, h, outerW, outerH }` to its
  children: the tier (`xs`, `sm`, `md`, `lg`), the shape (`tile`, `strip`, `column`, `box`) and the inner box in px.
- **`compact` is the summary card:** one headline value for a 1x1, a strip or a column. Supply it, so a small zone shows one
  reading, not a squeezed layout. `studio` is a second, denser summary.
- **Read data with the kit's helpers** (`get`, `num`, `has`, `fmt`) over the flat `p.data`. With no data under `prefixes`, the
  widget isn't drawn at all; with some, draw your own empty state (`<Empty>`).
- **Tag what InfoPanel can draw.** On `Num`, pass `ip={tag(key)}` (from `useIpTag()`); on `Metric` and `Bar`, pass
  `ipKey={key}`. The studio's InfoPanel conversion reads those tags; they draw nothing on the kiosk.

### Register and wire it

1. Run `npm run widgets:gen`. It writes the registry's folder list, the studio's loaders, each folder's `widget.json`, the
   catalog's generated blocks and the README's Presets section. `npm run widgets:gen -- --check` fails when one is stale.
2. Add the new files to `tests/feature-map.json` (every source file must match a feature, and verify says which doesn't).
3. Add the widget's sample keys to `src/widgets/__fixtures__/snapshot.json`.

## 3. Layout: work at every size

A widget runs from its `minSize` (often a 1x1 on a 7-inch panel) to a full 4K screen, in any face a theme brings.

- **Lay out from what the shell measures:** the tier, the shape and `w`/`h`. Use `roomy(w, h)`, `stacksIn(w, h)`, `fitRows`,
  `fillRows`, `fitGrid` and `useFitRows` in `src/widgets/core/layout.ts` to choose what to show.
- **Measure what a font decides.** A theme can bring a wider face, larger tracking or more padding, so any per-character
  estimate is a guess. The kit measures for you:
  - `FitNum` (`src/widgets/core/views.tsx`): a one-line figure, drawn at your estimate, then shrunk by as much as it runs over.
  - `FitList`: a list that keeps only the rows that end inside it, measured.
  - For your own: render the estimate, measure in a layout effect, keep what fits, and measure again when a size, the content or
    a font (`document.fonts` `loadingdone`) changes. Key the measured result to what it was measured for, so a reset can't land
    in the same batch as the measure (CodingAgents' cards never left their estimate because of that).
- **Hold the heights you plan with.** If a layout counts rows of a fixed height, give each row that height (`style={{ height }}`,
  `overflow-hidden`), so a taller face can't add pixels the plan didn't count.
- **One line stays one line:** `truncate`, and `whitespace-nowrap` on a label and value pair, with the space inside the text, not
  a flex gap (a screen reader reads `APID3D12` otherwise).
- **Drop the least important parts first** when a box is short (facts, then metrics), measured, not by a height threshold
  alone. In a one-line row, `PriorityRow` (`src/widgets/core/PriorityRow.tsx`) does it for you: give each item a `priority`
  (higher stays longer), a `label` and `alert` for one that must never go. It measures each item, shows the highest-priority
  set that fits on one line in your order, and names what it dropped in the row's `title` and accessible name.
- **Name the size by its class, not by pixels.** The shell hands a layout `cls` (and `roomy`) next to `w` and `h`: `low-strip`
  (under 56 px tall, one line), `strip`, `tile`, `column` or `box`, from the card's outer size
  (`sizeClassOf` in `src/widgets/core/size-class.ts`; the card root carries it as `data-wp-class`). Branch on it instead of a
  `w < 300` of your own: a test counts those comparisons per widget and fails when a count rises.
- **Check the 1x1, 2x1 and 1x2 sizes, a wide strip and a full panel,** under a monospace theme (TUI, Term) and a wide one
  (Anime, Holo).

## 4. Colour: read the card, never write a colour

The card is painted by the shell and carries the whole token contract ([theming.md](theming.md)). A widget reads it and
writes no colour of its own.

| Draw | With |
| --- | --- |
| text, secondary text, small print and labels | `var(--w-fg)`, `var(--w-muted)`, `var(--w-faint)` |
| the accent, and text on an accent fill | `var(--w-accent)`, `var(--w-accent-on)` |
| a gauge's empty part, lines, where data ramps start | `var(--w-track)`, `var(--w-border)`, `var(--w-fill)` |
| a panel or well inside the card | a wash of the ink: `bg-w-wash`, `bg-w-wash-2` (never a colour) |
| the OSD panel | `bg-w-osd` |
| state as text, a dot or a badge | `STATUS_INK.ok/warn/crit` (`var(--w-ok, …)`), or `TONES` for a tone |
| a second series | `seriesColour(sk, n, own)` |

The rules, each one learned from a widget that broke a theme:

1. **No literal colours on the card:** no hex, `rgb()`, `hsl()` or `oklch()` with numbers, and no Tailwind palette classes
   (`text-zinc-400`, `bg-white/10`). `npm run looks:scan` and `tests/looks/scan.test.ts` hold a baseline that only goes down.
2. **Status reads the card's status inks.** `STATUS_INK` (or `TONES`) for text, dots and badges. `STATE` is the literal set,
   only for the InfoPanel export and the meter ladders. A literal on a light card is dark-set red on cream.
3. **A series is `seriesColour(sk, n, own)`.** Under a theme pack it draws the card's `--w-sN`; under Classic and the skins the
   widget's own. Outside the skin context pass `packMarks(p)`. Never `hue(n)` alone.
4. **The info tone is the accent under any theme but Classic** (`ownLook(sk)`).
5. **Dim by ink, not opacity.** An inactive row draws its text in `--w-muted` and fades only its marks (an icon, a bar). `opacity`
   on text falls under 3:1. A disabled control may fade (WCAG exempts it).
6. **Text on a fill picks its ink from that fill**, not from the value that chose the fill: CoreHeatmap's `cellInk` reads each
   cell's own opaque colour and snaps to black or white. Text on the accent is `var(--w-accent-on)`.
7. **Labels on a wash use `--w-muted`, not `--w-faint`.** On a dark card faint is held to the card, not to a well inside it.
8. **A data colour that means something whatever the theme** (a weather condition, Steam's in-game green, a chatter's name, a
   temperature scale) may be a literal. Mark its element `data-theme-data="what it is"`: the theme check passes its colour and
   still holds its text to contrast. A data colour used as text must still read (`light-dark()`, as StreamChat's `readableName`
   does).
9. **Text over art** (a cover, a game banner) sets `ON_ART` (`src/looks/contract.ts`) on the part over the art. It re-points the
   inks, the status set and the accent for a dark ground.
10. **A part that picks its own ground by the card** (the mixers' LCD) reads `CardModeCtx`: whether the card is light or dark as
    drawn. A theme card on a light page is light, whatever its surface tone says.
11. **Canvas drawing** reads the variables from its element (`getComputedStyle(el).getPropertyValue("--w-fg")`) and redraws when
    they change.

The shell does the rest: on a card of a known colour it moves every text ink only as far as it must to read at 4.5:1, on the card
and on the OSD panel, and on a light card on its washes and status chips too.

## 5. Classic and the InfoPanel export

Classic is the reference Look: the InfoPanel export converts a widget as Classic draws it, and the other Looks are held to it.

- `tests/lib/settings-migrate.v8.test.tsx` renders the cases in `src/lib/settings-migrate.v8.cases.ts` and compares the markup
  with `tests/lib/__fixtures__/v8-parity.json`. A change that touches a widget's Classic markup fails it.
- Update a fixture entry only after diffing it and finding exactly the change you meant (a literal now read through a token, a
  class you added). Never refresh the whole file.
- A theming fix must not change what Classic draws on a dark card. Gate it on the theme being a pack (`packLook`), light
  (`CardModeCtx`), or a ground Classic's own colours already read on.

## 6. Test it

| Step | How | What it catches |
| --- | --- | --- |
| Unit and DOM tests | a test beside the others in `tests/widgets/<kebab-id>/` (`*.test.ts`, or `*.dom.test.tsx` with happy-dom) | logic, props, the markup's attributes |
| The generator | `npm run widgets:gen -- --check` | a stale registry, catalog or README block |
| Verify | `npm run verify` (`VERIFY_BROWSER=1` for the browser checks) | lint, types, the tests the feature map names, e2e, the overflow QA |
| Widget QA | `/?qa&w=<Id>` on `npm run dev` or a debug server; `npm run qa:widget -- <Id>` from the terminal | every size: overflow, empty states and the theme check per frame ([widget-qa.md](widget-qa.md)) |
| The theme audit | `node tools/qa/theme-audit.mjs --themes ../infopanel-themes --module <Id> --jobs 8` | the widget under every Look and variant |
| The kiosk | the widget in a real zone | the real panel |

In happy-dom, `light-dark()` and relative colours are dropped and `getComputedStyle` isn't a browser's. Test the string you set,
or test the drawn result in Playwright (`tests/e2e/`).

[Widget QA](widget-qa.md) is where you work on one widget: Sizes draws it at each span on a Panel's real cells, Free gives a frame
to drag to any size, Screen draws a layout's page as a kiosk does, and Data switches between the fixtures, stressed values and live
data. The demo data must give your widget content: add its sample keys to `src/widgets/__fixtures__/extra.json` and anything it needs set to
`src/qa/data/demo-settings.ts`, or the parity check fails on its empty state. `npm run qa:widget -- <Id>` writes its
report, the Copy for Claude text and a PNG per frame to `.cache/qa/<Id>/`, the loop to give a coding agent.

On Widget QA, `look=<id>` wears a Look, `spans=1x1,2x2` picks sizes and `panel=1024x600/12x6` the screen they are drawn on; the
chips show only the issues, flags or notes. `window.__qa2.findings()` returns every finding as JSON. Look at your widget under
Classic, a light theme (Anime, Paper), a dark one (Cyberspec) and a monospace one (TUI, Term).

The audit's `summary.txt` lists each finding by widget and kind. **Ship with none for your widget**, or with ones you can name as
deliberate. Fix each one at its cause and add a test for the symptom.

## 7. A widget package

The walkthrough is [widgets/README.md](../widgets/README.md) and the reference [package-format.md](package-format.md). In short:

1. Copy `plugins/weather-example` (in infopanel-plugins) or `widgets/example` (here). Set `id` to `plugin.<you>.<name>`.
2. Load it: **Marketplace › Developer › Choose folder…**. Edits follow within seconds; `console.log` shows on its Data tab.
3. The view returns a tree of the app's own nodes (`metric`, `ring`, `bar`, `spark`, `stat`, `text`, `grid`, `box`, `html`,
   `canvas`, …), so every theme applies. `widget.css` is scoped to the widget.
4. **Colours:** read only the `--w-*` tokens, with no fallback. A literal says why on its line with `theme-ok`.
   `npm run check:colours` in infopanel-plugins enforces it.
5. **Sizes:** use `ctx.size`, `ctx.w`/`ctx.h` and `@container` queries; return `{ title, compact, body }` so a 1x1 shows the one
   reading that matters.
6. **Test:** `npm test` (recorded replies through the connector harness), `npm run check` (what Themely runs),
   `node scripts/render.mjs <name> --theme <themes>/anime,<themes>/cyberspec` (drawn in the app, light and dark, with what the app
   refused; it fails a run whose card isn't the theme's or whose text doesn't read on it). The theme audit doesn't draw widget
   packages: the render tool with several `--theme` folders is the check across themes.
7. Sign, check, pack and submit: [publishing-packages.md](publishing-packages.md).

## A checklist before you call it done

- [ ] `meta.ts`, `widget.ts`, the component and a README with its four sections; `npm run widgets:gen` run and checked.
- [ ] Sample keys in the fixture snapshot (and demo settings if it needs any), so it draws content on the Widget QA page; files in
      the feature map; tests for the logic.
- [ ] A `compact` summary for small zones; every tier and shape laid out; the 1x1 looked at.
- [ ] Every fit that a font decides is measured, not estimated.
- [ ] No literal colours: tokens, `STATUS_INK`, `seriesColour`, washes; data colours marked `data-theme-data`.
- [ ] No `opacity` on text; text on a fill picks its ink from the fill.
- [ ] Classic's parity holds, or each changed entry is diffed and deliberate.
- [ ] `npm run verify` passes with `VERIFY_BROWSER=1`; the theme audit has no findings for the widget.
