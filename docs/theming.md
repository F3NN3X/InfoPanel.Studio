# Theming: the token contract

Every widget — built-in, a code widget or a scripted plugin — gets its card fill, text, muted text, accent, track and borders from the active Look (the screen's, or the page's when the page wears its own), unless the widget has an explicit override of its own. No widget paints its own card. A light pack gives light cards with dark text; a dark pack gives dark cards with light text.

This page is the contract widget and plugin authors write against, and the rules the app keeps so that it holds.

## The contract: `--w-*`

The app sets every one of these on each card root (`[data-part="card"]`), always, on every material. Read them with no fallback: `color: var(--w-fg)`.

| Token | What it is |
|---|---|
| `--w-card` | the card's flat colour (its material's export colour; the page colour for a see-through card) |
| `--w-fg` | primary text on the card |
| `--w-muted` | secondary text |
| `--w-faint` | small print, labels, axis ticks |
| `--w-accent` | the accent |
| `--w-accent-on` | text drawn on an accent fill (white or near-black, whichever reads) |
| `--w-track` | the empty part of a ring, bar or meter |
| `--w-border` | lines and dividers inside the card |
| `--w-fill` | the colour data-viz ramps start from |
| `--w-ok` / `--w-warn` / `--w-crit` | status colours, tuned for the card's tone (darker on a light card) |
| `--w-s1` … `--w-s6` | series colours (the Look's, else the accent turned round the hue wheel) |

The card root also carries `data-tone="light|dark|theme"` and `color-scheme`, so `light-dark()`, scrollbars and form controls follow the card.

Derive what you need from these, on the element that uses it: `color-mix(in oklab, var(--w-fg) 8%, transparent)` for a panel inside the card, `oklch(from var(--w-accent) l c calc(h + 40))` for one more hue. Built-in widgets have Tailwind colours for the same set: `text-w-fg`, `text-w-muted`, `text-w-faint`, `bg-w-card`, `bg-w-wash` (a 6 % wash of the ink), `bg-w-wash-2` (11 %), `border-w-border`, `bg-w-track`, `text-w-ok` and so on (`src/index.css`).

The older shadcn tokens (`--card`, `--foreground`, `--muted-foreground`, …) still exist for the app's own chrome and panels, and they follow the Look too (see "The Look sets the colour tokens"). Widget code should not read them: they describe the screen, not the card the widget sits on.

### Text over art

Text over cover or game art (a backdrop, a banner, a poster) is the one place the ink does not follow the card: the art is dark or scrimmed dark whatever the Look. Set `ON_ART` (or `ON_ART_SHADOWED`, `src/looks/contract.ts`) on the part that sits on the art; it re-points `--w-fg`, `--w-muted`, `--w-faint`, `--w-track` and `--w-border` there, the status inks to the dark set and `--w-accent` to the card's accent lifted to read on the art (`--w-accent-art`, set on the card in index.css), so the code inside keeps reading the contract. The scrim itself may be a literal; mark its element `data-theme-ok="why"`.

## The order of precedence

Lowest first; a later layer wins:

```
app defaults
 → screen Look        its card, ink and accent (the Look layer, src/looks/user-packs.ts layerOf)
 → screen values      what the screen sets of its own (locks force these down to every page and widget)
 → page Look          when the page wears a Look of its own (its Look section custom, the screen not locking it)
 → page values        sections the page made its own
 → widget values      sections the widget does not follow (Follow off), and per-widget rows
```

`resolveStyle` (`src/lib/style-resolve.ts`) is the one place this happens; `tests/lib/theme-foundation.test.ts` holds a test for each row.

Three rules sit on top of the order:

1. **A card is one unit.** A Look's ink (text, secondary text, status colours) goes with the Look's own cards. On a card that is not one of them — a widget's own Glass, a screen's Matte — the card's tone inks it instead, so a light Look's navy text never lands on a dark card. Ink a level sets of its own stays.
2. **`theme` and `auto` are the active Look's card.** `surface: "theme"` ("the theme's card") and `surface: "auto"` ("the skin's own card") draw the active Look's card when that Look has one; under Classic and the built-in skins they keep their old meaning.
3. **Ink must read.** A text colour under 3:1 against its card (secondary text under 2:1) is unreadable, and the card's tone inks it instead (`readableInk`, `src/looks/contract.ts`). A Look's own ink is held to more (4.5:1 and 3:1) by the rendered check below.

### The Look sets the colour tokens

A pack Look's T1 colours become the screen's colour tokens (`lookThemeTokens`, `src/lib/theme.ts`): `bg` → `--background`, `surface` → `--card`, `fg` → `--foreground`, `muted` → `--muted-foreground`, `border`, `accent` → `--primary` and `--ring`. They are set once on the screen's root, so the theme card, panels, the island and every `bg-card` follow the Look. The screen's stored colours win only where the user changed them after the last theme picked there wrote them; a page that wears its own Look shows that Look's colours.

## Rules for widget authors

The step-by-step paths are [Creating a widget](creating-a-widget.md) and [Creating a theme](creating-a-theme.md).

- Paint no card. The shell paints it; your root is transparent. A panel or well inside the card is a wash of `--w-fg`, not a colour.
- Read only `--w-*` (or the `w-*` Tailwind colours) for anything on the card: no hex, `rgb()`, `hsl()`, `oklch()` literal, no `bg-white/…`, `text-zinc-…`, `from-black/…`.
- Data colours that mean something regardless of the Look (a weather condition, a brand's status colour, a temperature ramp) may be literals; draw them as marks (a dot, an icon, a bar), never as the text or the ground.
  Mark the element `data-theme-data="what it is"`: the rendered check passes its colour and still holds its text to contrast. A data
  colour that has to be text (a chatter's own name colour) is held to a lightness that reads on the card's tone (`light-dark()`, as
  StreamChat's `readableName` does).
- A second series is `seriesColour(sk, n, own)`, never `hue(n)` alone: under a pack Look it draws the card's `--w-s<n>` (the Look's
  series, else the accent turned round the wheel), under Classic and the skins the widget's own. Outside the card's skin context, pass
  `packMarks(p)` (`src/widgets/core/t3-tokens.ts`).
- Status reads `--w-ok`, `--w-warn`, `--w-crit` (`STATUS_INK` in the kit, `TONES` for a tone). `STATE` is the literal set, for the InfoPanel export and the meter ladders only.
- The shell holds every text ink (`--w-fg`, `--w-muted`, `--w-faint` and the status inks) to 4.5:1 on the card and on the grounds the
  card paints under text: the OSD panel (`bg-w-osd`) on any card, and on a light card the stronger wash and a status ink's own chip
  (`readableInks`, `src/looks/contract.ts`; each ink moves only as far as it must). On a dark card's wash, label in `--w-muted`, not
  `--w-faint`. A light card's series past the first are no lighter than OKLab L 0.48, so they read as text too.
- A kit tone's info colour is the accent under any Look but Classic (`ownLook(sk)`, `src/widgets/shared/layout-kit.tsx`); the kit's
  signal cyan is Classic's.
- Dim an inactive row by its inks (`--w-muted`), not `opacity` on its text: a row faded whole falls under 3:1. Fade only its marks (an
  icon, a bar). A disabled control's faded text is fine (WCAG leaves it out, and the check does too).
- A figure on one line fits its width measured (`FitNum`, `src/widgets/core/views.tsx`), not by a per-character estimate alone: a
  pack's figures can be wider.
- A fill with text on it picks the text's ink from the fill (`cellInk`, CoreHeatmap: white below OKLab L 0.565, near black above), not
  from the value that chose the fill.
- A part that picks its own ground by the card (the mixers' LCD) reads `CardModeCtx` (`src/widgets/core/theme.ts`): whether the card
  is light or dark as drawn, which a theme card's surface tone does not say.
- Text on the accent reads `--w-accent-on` (picked by contrast), not a lightness cut-off.
- Canvas drawing reads the variables from the element (`getComputedStyle(el).getPropertyValue("--w-fg")`) and redraws when they change.

## Rules for scripted plugins

Scripted widgets render in the same document as the card (the worker only builds the tree), so the contract reaches them by plain CSS inheritance; their `view.css` is scoped to the widget and sits in the `scripted` layer, under the app and the pack. The same rules apply, and `npm run check:colours` in infopanel-plugins enforces them (see its AGENTS.md). A plugin's own exceptions — weather icons, a logo plate — carry a `theme-ok` comment saying why.

## The checks

- **Static** (`tools/looks/scan.mjs`, `tests/looks/scan.test.ts`): hex and `rgb()`/`hsl()`/`oklch()` literals outside `src/looks/` and Tailwind palette classes in widget code, held to a baseline that only goes down. A line with `theme-ok` on it (a `data-theme-ok` attribute, a comment) passes.
- **Unit** (`tests/lib/theme-foundation.test.ts`, `tests/widgets/core/Widget.test.ts`): the order of precedence, the owner's screen as a fixture (`src/widgets/__fixtures__/screens/my-default.json`), the whole contract on every material, and the readability floor.
- **Rendered** (`tests/e2e/theme-contract.spec.ts`): every built-in widget, and the scripted widgets the fixture screen uses, drawn under a light pack (Anime) and a dark pack (Cyberspec); from computed styles, each card follows the Look's tone and its text keeps 4.5:1 (secondary 3:1) against `--w-card`.
- **Audit** (`tools/qa/theme-audit.mjs`): the Widget QA page's own checks (overflow, and the adoption check: colours that are not the
  Look's, text outside a pack's fonts, text under 4.5:1 / 3:1 on the ground it is painted on) for every widget under every Look the app
  can wear: the built-in ones, every theme package of a themes checkout and each of its variants, and each page palette. `--resume`
  goes on from the reports a run already wrote. It takes about two hours at `--jobs 8`; run it before a theme or kit change ships.
- **Speed** (`tests/perf/kiosk-theme-switch.perf.ts`): the cost of switching the screen's Look on a kiosk-sized page.
- **Screenshots** (`tools/theming/screen-shots.mjs`): every page of a stored screen under each theme, with the cards each page drew, for a before and after.

## Why this changed (December 2026)

Themes applied on one page of a screen and not the others. A screen Look sat under the screen's own stored values, so a `surface: "theme"` the screen kept from before the Look beat the Look's card; `theme` drew the screen's colour tokens, which a Look never set (they stayed the zinc defaults); and the Look's navy text still applied, on top of that dark card. A page that named the Look itself sat over the screen's values and drew correctly. The three rules above and the Look-derived tokens close each step of that.
