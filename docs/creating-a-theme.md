# Creating a theme

This is the path from an idea to a published theme, in the order to do it. It links to the references rather than repeating
them:

- [Theming: the token contract](theming.md): what a theme is drawn into, and the rules widgets follow.
- [Building an advanced theme pack](building-an-advanced-theme-pack.md): every pack feature in depth, built step by step on
  Cyberspec.
- [Customization guide › What a theme pack can set](customization-guide.md#what-a-theme-pack-can-set): the short reference for
  every key.
- [Package format › theme.json](package-format.md#themejson): the manifest.
- [Publishing on Themely](publishing-packages.md): keys, signing and submitting.

Every theme lives in the [F3NN3X/infopanel-themes](https://github.com/F3NN3X/infopanel-themes) repository, one folder each
under `themes/`. The app ships no theme packs of its own.

## 1. What a theme is, and which kind you need

| You want | Make | Where |
| --- | --- | --- |
| Different colours for the app and its cards, nothing more | a **theme package** with a `look.json` and no `pack.json` | infopanel-themes |
| Your own fonts, card paint, page art, frames, effects or motion | a **theme package** with `look.json`, `pack.json` and usually `pack.css` | infopanel-themes |
| A new page palette in the Theme page's list (Zinc, Paper, Ocean…) | a preset in `THEME_PRESETS`, `src/lib/theme.ts` | the app (a code change) |
| A new built-in skin (Ink, HUD, Synth…) | a skin in `src/widgets/core/skins/` | the app (a code change, rarely the right answer) |

New themes are packages. A package can do everything a skin can and more, ships and updates on its own, and can't break the
app. The rest of this page is about packages.

A theme package has three layers:

- **The Look (`look.json`):** the colours for each mode, the card material, the data styles (numerals, rings, series, meters)
  and the variants. A Look alone is a complete theme.
- **The pack (`pack.json`):** what the app draws for the theme, such as fonts, page layers and effects, a frame, ornaments,
  motion and an effect script, plus the list of every asset file.
- **Pack CSS (`pack.css`):** paint for the documented parts of a card (`[data-part="card"]`, `num`, `label`, `ring`, …), under an
  allow-list grammar.

**The app owns where things go; the theme owns what they look like.** A theme can't move, resize or hide a widget, and the only
code it may carry is one sandboxed effect script.

## 2. What the app guarantees, and what the theme must

Every card carries the whole token contract (`--w-card`, `--w-fg`, `--w-muted`, `--w-faint`, `--w-accent`, `--w-accent-on`,
`--w-ok`, `--w-warn`, `--w-crit`, `--w-s1`…`--w-s6`, …), and every widget reads only those
([theming.md](theming.md#the-contract---w-)). So a theme sets colours once, and every widget, built-in or plugin, follows them.

On top of what you write, the app also:

- **Keeps text readable.** It holds every text ink (fg, muted, faint, ok, warn, crit) to 4.5:1 on the card and on the grounds
  the card paints under text: the OSD panel on any card, and on a light card its wash and a status ink's own chip. It moves each
  ink only as far as it has to (`readableInks`, `src/looks/contract.ts`).
- **Fills in the rest.** It derives the series you don't set from your accent; on a light card no series is lighter than OKLab
  L 0.48. It picks `--w-accent-on` (white or near-black) by contrast.
- **Handles text over art.** Text over game or cover art gets the dark ink set and your accent lifted to read on the art.

It can only do that from colours it can read. The theme must:

- **Write plain hex colours** in `t1` and in the variants. A `var()` or a gradient there can't be checked or corrected.
- **Give the card a flat colour.** The material's `export` is the card's colour as a plain hex. Without it, the card is
  see-through and inherits the page's colour, and the contrast corrections have nothing to measure against.
- **Pass the import's contrast check.** A variant that sets a text or status colour under 4.5:1 on the pack's cards is refused
  at import.
- **Say which modes it supports** (`modes.supported`). A dark-only design is fine; don't add a light mode that is a different
  design.

## 3. Start a new theme

1. **Copy a theme close to yours.** Copy `themes/example` from this repository (navy glass, one font, a page gradient), or the
   folder of a published theme in infopanel-themes. Copy it into infopanel-themes as `themes/<name>/`.
2. **Give it its own names.** Every name must be the theme's own, so it can sit beside every other theme:

   | Where | Field | Value |
   | --- | --- | --- |
   | `theme.json` | `id` | `theme.<publisher>.<name>` (our themes: `theme.f3nn3x.<name>`) |
   | `look.json` and `pack.json` | `id` | `<publisher>-<name>`, the same in both |
   | `look.json` › `t2.materials` | the material's key | `look-<publisher>-<name>` (name the variants' materials after it) |
   | `pack.json` › `fonts[].family` | each family | `pack-<publisher>-<name>`, `…-mono`, `…-display` |

   Lowercase letters, digits and hyphens only.
3. **Keep the folder to the files the app knows:**

   ```
   themes/<name>/
     theme.json   the manifest: apiVersion 1, id, title, semver version, look, pack, permissions
     look.json    the Look
     pack.json    the pack (optional: without it the theme is a plain Look)
     pack.css     optional paint for a card's parts
     OFL.txt      the fonts' licence (when it bundles fonts)
     assets/      woff2 fonts, images (svg, png, webp, avif, jpg, gif), at most one effect script (.js)
   ```

   The app refuses a pack folder with any other file (a README, say). In infopanel-themes, where each image came from goes in
   `credits/<name>.json`, and a third-party kit's licence in `licences/`, both outside the theme's folder.
4. **List every asset.** Each file in `assets/` is listed in `pack.json`'s `assets` with its exact size in bytes. An unlisted
   file, or a size that doesn't match, is refused. The themes repository checks files out byte for byte (`.gitattributes`:
   `themes/** -text`), so a Windows checkout keeps the sizes; don't change that.
5. **Ask only for the permissions you use** (`theme.json` › `permissions`): `fonts` for embedded fonts, `stage` for page layers
   or effects, `script` for an effect script.

## 4. The Look: colours, card, data styles, variants

### Colours for each mode (`t1`)

`t1.dark` and/or `t1.light` set each of these tokens to `{ "value": "#hex" }` or to an alias of another token (`"{accent}"`):

| Token | What it is |
| --- | --- |
| `bg` | the page |
| `surface`, `surface-2` | the card and a raised surface on it |
| `fg`, `fg-2` | text, and its second level |
| `muted` | secondary text and labels |
| `border`, `border-soft` | lines |
| `accent`, `accent-on`, `accent-hover`, `focus-ring` | the accent, text on an accent fill, its hover, the focus ring |
| `ok`, `warn`, `crit`, `info` | status colours |

Rules of thumb:

- `fg` on `surface` at 7:1 or more, `muted` at 4.5:1 or more. Small print and labels are text too.
- Status colours read on the card as text, at 4.5:1. On a light card, the light set's tones (`#15803d`, `#a15c07`, `#c4261d`)
  are a good start.
- One accent. The app turns its hue round the wheel for the series you don't set.

### The card (`t2`)

`t2.materials` defines the card. Its keys are `kind` (`solid`, `gradient`, `glass` or `lcd`), `tone` (`dark` or `light`: which ink
the card takes), `fill`, `fill-2`, `fill-alpha`, `fill-angle`, `blur`, `blur-fallback-alpha`, `border`, `background` (any
paint, layered), `shadow`, `clip`, `text-shadow`, `faint`, `track` and `export`. `t2.default` names the one the Look wears.

- **`tone` must match the card.** A light card is `"tone": "light"`; the app inks it dark and picks the light status set.
- **`export` is the card's flat colour as a hex.** The InfoPanel export draws it, and the contrast corrections and checks read
  it. On a translucent card, give the colour it looks like over the page.
- A variant may bring its own material (Glass's four skies, Cozy's light and dark cards). Name it in the variant's `surface`.

### Data styles (`t3`)

`t3` styles what widgets draw: numerals (`num-family`, `num-weight`, `num-effect`, `num-fill`, `num-glow-color`), labels
(`label-case`, `label-color`), series (`series-1`…`series-6`), meters, rings (`ring-style`, `ring-width`, `ring-fill`), sparks,
icons, slabs, readouts and the card style. The full list is `T3_TOKENS` in `src/looks/t3.ts`, and each key is described in the
[advanced guide](building-an-advanced-theme-pack.md) and the
[customization guide](customization-guide.md#what-a-theme-pack-can-set).

- **Set the series** (`series-1`…`series-6`) when the accent's hues turned round the wheel don't suit the theme. A monochrome
  theme should set them, or every series is the same grey.
- Leave a key unset to keep the widget's own value. Under a pack Look a series you leave unset is the card's `--w-sN`, never
  the widget's own colour.

### Variants

`variants` are the theme's palettes, picked under **Variant**. A variant's `values` may set `accent`, `surface`,
`surfaceOpacity`, `blur`, `radius`, `padding`, `gap` and the colours `textColor`, `mutedColor`, `ok`, `warn`, `crit`,
`borderColor`, `glowColor` and `numGlowColor`. A colour may be derived from the variant's accent in OKLCH:

```json
"textColor": { "from": "accent", "l": 0.94, "c": 0.03 }
```

- The first variant should repeat the Look's own colours, so picking it puts the theme back.
- Each variant is checked on its own: its text and status colours must read on its card.
- A light and a dark variant in one theme is fine (Cozy, Comic Book, Anime). Give each its own material with the right `tone`.

## 5. The pack: fonts, page, frame, motion

`pack.json` holds the gallery facts (`id`, `name`, `version`, `tags`, `description`, `modes`) and what the app draws:

- **`fonts`:** subset woff2 files under the SIL Open Font License only, each with `family`, `source`, `file`, `weight` (a range:
  `"100 500"`), `licence: "OFL-1.1"` and `copyright`. The OFL text goes in `OFL.txt`. Never load a font from a font host. Name
  the families in `look.json` › `fonts` (`body`, `mono`, `display`).
- **`stage`:** the page's layers and effects, drawn behind the screen.
- **`frame`, `ornaments`, `motion`, `script`:** see the [advanced guide](building-an-advanced-theme-pack.md), sections 5 to 11.
  Everything that moves holds still below the Full effects level, in lite mode and under reduced motion.
- **`assets`:** every file in `assets/` with its size in bytes.

## 6. Pack CSS

`pack.css` paints the documented parts of a card. The grammar (`src/looks/user-css.ts`) is an allow-list:

- **Selectors** are the parts `[data-part="…"]`: `card`, `header`, `label`, `num`, `unit`, `ring`, `bar`, `meter`, `spark`,
  `threshold`, `range`, `fader`, `icon`, `chip`, `button`, `status`, `alert`, `tab`, `legend`, `mono`, `row`, `row-head`,
  `cell`, `decimals` and `readout-bar`. They may be joined with the plain combinators, may end in `::before` or `::after`, and
  `*` (or `[data-part="x"] *`) may set type alone.
- **Colours** are hex or `rgb()` literals, `color-mix()` of those, `currentColor`, a theme colour (`var(--w-fg)`,
  `var(--w-accent)`, `var(--w-s1)`, …), or a `var(--pack-*)` defined in the same file. Prefer the theme's colours: then every
  variant's palette reaches your paint.
- **Not allowed:** `!important`, `@import`, fonts from a URL, `url()` other than a file of the pack (and only on the card or a
  pseudo-element), and any at-rule but `@keyframes pack-*`.
- **Never hide content.** A rule that makes text or a mark unreadable is refused by the render check at import.

Good habits:

- **Paint on `card` and its pseudo-elements.** A `::before` covering the card is read as the ground text sits on, so the checks
  hold text to it.
- **Don't recolour text with a literal.** It skips the contrast corrections. Use `var(--w-*)`, or set the colour in `t1` or a
  variant.
- **Put decoration in a pseudo-element, not on the text.** Field Kit's ink tab and Tape '86's stripe band are `::before` and
  `::after` on the card.

## 7. Develop it in the app

1. Clone infopanel-themes next to Sidegrid's checkout, `InfoPanel.Studio` (or set `INFOPANEL_STUDIO` to the Studio checkout), and run `npm ci` in
   Studio.
2. In the app, open **Marketplace › Developer › Choose folder…** and pick `themes/<name>`. It shows on the **Theme** page under
   **Yours** as **Local folder (testing)**. Apply it. Each saved edit shows within a few seconds.
3. Try every variant (**Quick changes › Variant**) and every **Effects** level (Full, Calm, Off), with lite mode and reduced
   motion.

## 8. Check it

Run these in order. Each one catches what the one before can't.

| Step | Command (from the theme repo unless noted) | What it catches |
| --- | --- | --- |
| Folder tests | `npm test` | every theme's folder: ids, files, asset sizes, the byte-exact rule |
| Themely's check | `npm run check` or `node scripts/check.mjs themes/<name>` | `sidegrid-package check` (envelope, permissions), the pack validator the import runs, the script's analysis and perf run, licences and credits |
| The validator alone | `node tools/validate-pack.mjs <folder>` (in Studio) | each problem with its rule |
| Rendered | `node tools/packs/themely-check.mjs <folder> --render` (in Studio) | wears the pack at 1x1, 2x2, 4x2 and 4x4, kiosk shots at every Effects level |
| Widget QA | open `/?qa&look=<theme id>` on a debug server, then Check all | every widget at every size under your theme: overflow and the theme check, per frame |
| The audit | see below (in Studio) | every widget, size, view and variant, read and grouped |

### Widget QA

Open `/?qa` on the dashboard server (`DASHBOARD_DEBUG=1`, a debug build); [Widget QA](widget-qa.md) has the whole page. Useful
parameters:

- `look=<theme id>&variant=<variant id>`: wear your theme and a variant.
- `w=Clock`: the widget on the stage; `module=Clock,CpuMonitor`: list only these widgets.
- `spans=1x1,2x2,4x2`: only these sizes.
- `panel=1024x600/12x6`: the screen size and grid the frames are drawn on.

**Check all** (`c`) checks every listed widget. Each flag names the property, the colour and the element: `colour` (not the
theme's), `font` (not the pack's), `contrast` (with the ratio, what it needs and the ground); overflow findings are listed beside
them, and the Flags chip shows only the flags. In the browser console, `window.__qa2.findings()` returns the same as JSON.

### The theme audit

`tools/qa/theme-audit.mjs`, in Studio, reads every widget under every Look with the page's own checks and groups what it finds.
It needs `npm run build` and the debug server (`cargo build -p sidegrid-server` in `src-tauri`, or `SERVER_CMD=<path>`):

```
node tools/qa/theme-audit.mjs --themes ../infopanel-themes --looks theme.f3nn3x.<name> --jobs 8 --out .cache/audit-<name>
```

- `--looks` limits it to your theme. Its variants are included unless you pass `--no-variants`.
- `--spans 2x2,4x2` limits the sizes, and `--module` the widgets. Each widget's views (a widget with two or more) are read too, each
  at its own size. Layouts and the app's page palettes are not read: the audit reads widgets, not saved screens.
- The audit reads the built-in widgets. The QA page doesn't draw widget packages (`--plugins` installs them on the scratch server,
  but draws nothing more), so check the plugins under your theme with the plugins repository's render tool:
  `node scripts/render.mjs <plugin> --theme ../infopanel-themes/themes/<name>`. It fails a run whose card isn't the theme's or
  whose text doesn't read on it.
- `<out>/summary.txt` lists each finding by widget and kind across runs, worst first. `<out>/<look>.json` is the full report for
  each run.
- The whole set (every Look, theme and variant) takes about two hours at `--jobs 8`. `--resume` goes on from the reports a cut
  short run already wrote.

**Ship with an empty summary**, or with findings you can explain as deliberate (a data colour, a disabled control).

## 9. Reading the findings, and what usually causes them

| Finding | Usual cause | Fix |
| --- | --- | --- |
| `contrast` on text, ground is the card | a `t1` or variant colour too close to the card | raise it to 4.5:1 (7:1 for `fg`) |
| `contrast`, ground is a panel or chip | an ink at the edge on the card, under 4.5:1 on a panel | give the ink a margin; the app corrects only plain hex colours |
| `contrast` under a variant only | the variant's own text or card | check its derived colours; set a literal where a derived one fails |
| `colour` from your `pack.css` | a literal colour where a theme colour belongs | use `var(--w-*)` or a `--pack-*` the variant can change |
| `font` | text set in a face the pack doesn't bundle | name the face in `look.json` › `fonts`, or bundle it |
| `clipped` or `overlaps`, under your theme only | a wider face, larger tracking or padding from `pack.css` | trim the padding; report it if a widget doesn't measure its fit |
| the pack refused at import | an unlisted file, a wrong size, a non-OFL font, a CSS rule outside the grammar | the report names the rule |

If a finding is the widget's fault (it draws its own literal colour, or guesses a size it should measure), fix the widget, not
the theme. [Creating a widget](creating-a-widget.md) has the rules widgets follow.

## 10. Publish

1. Raise `version` in `theme.json` and `pack.json`.
2. Sign it: `node tools/packages/sign.mjs <folder> --key <you>.key` (in Studio).
3. Pack it: `node scripts/pack.mjs themes/<name>` (in the theme repo) checks it and writes the ZIP into `dist/`.
4. Submit it on Themely. Review, updates and refusals are in [publishing-packages.md](publishing-packages.md).

Nothing in infopanel-themes is published until its owner says so.

## A checklist before you call it done

- [ ] Own ids everywhere: package, look, pack, materials, font families.
- [ ] Only the files the app knows in the folder; every asset listed with its size; fonts OFL with `OFL.txt`; credits written.
- [ ] Every material has the right `tone` and a hex `export`.
- [ ] `fg` 7:1, `muted` and status colours 4.5:1 on every card, in every variant.
- [ ] Series set if the accent's turned hues don't suit (always for a monochrome theme).
- [ ] `pack.css` uses theme colours, paints the card and its pseudo-elements, never the text with a literal.
- [ ] Everything that moves holds still below Full, in lite mode and under reduced motion.
- [ ] `npm test` and `npm run check` pass; the theme audit's summary is empty for every variant.
- [ ] Looked at in the app: the smallest sizes (1x1, 2x1), a full panel, every variant, Effects Full, Calm and Off.
