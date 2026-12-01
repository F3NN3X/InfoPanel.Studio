# Theming foundation: design note (draft for review)

Status: proposal, before the refactor. Scope: make Looks and theme packs apply the same way to every widget, built-in or scripted.

## 1. Why Anime works on Page 8 and nowhere else

Checked with the real resolver (`resolveStyle`, `src/lib/style-resolve.ts`) against `MyDefault.json` and Anime's Look layer:

| Page / widget | lookId (from) | surface (from) | textColor (from) |
|---|---|---|---|
| Main / WaveLink, GameSpotlight | anime (screen) | `theme` (**screen's own value**) | `#1e2240` (Look) |
| Page 7 / TerraMaster | anime (screen) | `theme` (**screen's own value**) | `#1e2240` (Look) |
| Page 8 / UniFi | anime (**page**) | `look-theme.f3nn3x.anime` (Look) | `#1e2240` (Look) |

The chain of causes:

1. **The Look layer sits under its own level's values.** In each level, resolution goes override → Look. A screen Look therefore sits under the screen's stored values. A page Look is the exception: it sits over the screen's values (`pageLook` in `resolveStyle`, `onPage` in `themeSet`). Page 8 names Anime itself with `follow.skin = false`, so its Look's card wins there.
2. **The screen keeps a stale `surface: "theme"`.** Picking a Look at a screen (`atScreen`, `theme-apply.ts`) merges: any value the last theme didn't write counts as the level's own and stays. `surface: "theme"` was set before Anime, so it survived.
3. **`theme` paints from the screen's colour tokens, and a Look never sets them.** `surface: "theme"` is `THEME_SURFACE` (`materials.ts`): `hsl(var(--card))`. A Look preset's tokens fall back to `DEFAULT_THEME` (dark zinc), which is why `appliedTheme` says "Anime" but its `tokens` are zinc. The result is a near-black card.
4. **Card fill and text colours come from different levels.** The screen sets no `textColor`, so the Look's navy `#1E2240` and pink `#C2184B` apply as `--w-fg`/`--w-accent` (`textVars`, `chromeVars`) over whatever material won. The text comes from Anime and the fill from zinc, so labels drawn in the muted or accent colour vanish.
5. **Panels follow only the old tokens.** `PANEL_SKIN_VARS` (`panel-skin.tsx`) maps `--w-*` back onto `--foreground`/`--muted-foreground`, so a panel never sees the Look at all.

The widgets themselves are mostly not at fault. WaveLink, FpsMonitor, Network and all six plugins already read `--w-*`, and the plugins never paint their own card. They render dark because the host hands them a dark card with light-Look text. Stream Deck and the game-art cards look fine because they draw their own key and art surfaces.

## 2. What other systems do (research summary)

- **Token tiers** (Primer, Material 3, Salesforce styling hooks): primitives are private, components read only a small *semantic* set (20–40 names), and component tokens default to semantic ones. A mode switch changes the semantic values, never the component code.
- **Static CSS and variables over runtime JS** (GitHub's post): GitHub moved theming out of the JS runtime into static CSS and CSS variables. Their numbers come from that migration (SSR −55 %, component init −25 %), not from theme switches, but the same design keeps a theme switch to close to zero React work.
- **Switch cost:** changing an *inherited* custom property invalidates the subtree under the element it is set on. So set the tokens once, on the narrowest common root, not per card. `@property { inherits: false }` only helps for non-inherited hot variables. Keep `transition: all` and `backdrop-filter` off themed elements on low-end GPUs.
- **Cascade:** `@layer` decides between layers before specificity, and `@scope` contains pack CSS to one card. Both are available in WebView2 (`@scope` since Chrome 118).
- **Derivation:** `color-mix()` (Chrome 111) and relative colours (`oklch(from …)`, Chrome 119) derive muted, track and border from fg and card. That saves stored values but costs recalc time, so precompute in JS once per Look where it's hot.
- **Third-party widgets:** Home Assistant cards inherit documented CSS variables through shadow DOM. VS Code and Figma inject a prefixed, documented variable set plus a `light`/`dark` class into their iframes. The common thread is one documented, versioned namespace that is always fully set, so authors never need fallbacks. Our scripted widgets render in the same DOM (the Worker only builds the tree), so plain inheritance works and no injection is needed.

## 3. What we keep

- The Look file (T0 primitives → T1 semantic → T2 materials → T3), its schema, its variants, and the materials registry.
- `--w-*` as the widget contract namespace (≈1 100 reads in the app; every plugin uses it).
- The static `[data-mat]` card rule and `--w-mat-*`, the `@layer look { @scope ([data-look]) }` pack CSS, and the `scripted` layer for plugin CSS.
- The screen → page → widget levels, follow/lock flags and the "a pick adds to the level" rule for values the user really chose.

## 4. What changes: the target model

### 4.1 One rule: a card is one unit

The material (fill) and its ink (text, muted, faint, track, border, accent-on) resolve **together**, from the level whose Look or override supplied the card. A colour override applies only when it sits at the same level as the card or above it. A light Look's navy text can then never land on a card that came from somewhere else. If an explicit override still gives text under 4.5:1 against the card, the tone's own ink is used and the Studio shows a warning.

### 4.2 `surface: "theme"` means the active Look's card

The `theme` material resolves to the active Look's default card when that Look has one, and to the token card otherwise (Classic). This fixes MyDefault without rewriting your data: the stale `theme` now draws Anime's sakura card. No stored value has to be migrated or cleared.

### 4.3 The Look owns the colour tokens

A Look with T1 values derives the level's semantic tokens: `bg`→`--background`, `surface`→`--card`, `fg`→`--foreground`/`--card-foreground`, `muted`→`--muted-foreground`, `border`, `accent`→`--primary`/`--ring`. These are set once on the screen root, or on the page root for a page Look. Stored `profile.theme` tokens apply only where they differ from the theme's snapshot, meaning the user edited them. Panels, Tailwind `bg-card` and the island then follow the Look too.

### 4.4 Order of precedence (lowest first)

```
app defaults
 → screen Look        (its T1 tokens + material + variant)
 → screen overrides   (values the user set at the screen; locks force these down)
 → page Look          (when the page names its own)
 → page overrides     (sections the page made its own, not locked)
 → widget Look        (only where the widget's Look section is its own)
 → widget overrides   (sections that don't follow)
```

Rule 4.1 applies within this order: ink never comes from a level below the card's.

### 4.5 The token contract (`--w-*`, v1)

Set on every card root and always complete, so authors write `var(--w-fg)` with no fallback. Changing one of these names is a breaking contract change.

| Token | Meaning |
|---|---|
| `--w-card` | the card's flat colour (the material's export colour, for contrast and solid fills) |
| `--w-fg` / `--w-muted` / `--w-faint` | primary / secondary / small-print text on the card |
| `--w-accent` / `--w-accent-on` | accent and the text on an accent fill |
| `--w-track` | the empty part of a ring, bar or meter |
| `--w-border` | lines and dividers inside the card |
| `--w-fill` | the start colour of data-viz ramps |
| `--w-ok` / `--w-warn` / `--w-crit` | status colours, readable on this card (light and dark sets) |
| `--w-s1` … `--w-s6` | series colours (defaults derived from accent) |
| `data-tone="light|dark"` + `color-scheme` | for `light-dark()`, scrollbars and form controls |

The shadcn tokens are re-scoped on the card from the same set (extending `tokenScope` with `--card`, `--muted`, `--border` and `--primary`), so old code that reads `bg-card` still follows the card. The one legitimate exception is text over cover art: it uses `--w-on-art-*`, defined once, instead of ad-hoc whites.

### 4.6 Speed

The screen and page tokens are set once on the screen root, or on the page root for a page Look. Cards set only what differs from that. A Look switch is then one style write on one root plus the per-card material, with no per-card React re-render for text colours. Before/after numbers come from a new perf spec on a 1920×550 kiosk page.

## 5. Work plan (after approval)

1. Resolver: card-unit rule (4.1), `theme` = Look card (4.2), Look-derived tokens (4.3), complete contract (4.5), tests for every row of the precedence table using MyDefault as a fixture.
2. Built-ins: move GameSpotlight, CodingAgents, StreamDeck, Weather, stream-control, stream-mixer, stream-chat, audio-fader, SystemOverview, CpuMonitor, panels and the rest of the audit list onto the contract.
3. Plugins (infopanel-plugins): drop fallbacks the contract makes redundant; markets' logo plate and weather's icons stay as documented exceptions. Document the contract in `docs/theming.md` and the plugins repo's `AGENTS.md`/README. Run the 25 themes' checks.
4. Checks:
   - **Rendered:** Playwright renders every built-in and the MyDefault plugins under Anime and Cyberspec, and asserts the card follows the Look's tone, fg ≥ 4.5:1 and muted ≥ 3:1 against `--w-card`.
   - **Static:** extend `tools/looks/scan.mjs` to flag Tailwind palette classes (`bg-white/…`, `text-zinc-*`) and hardcoded fills in widget and plugin code.
   - **Speed:** a perf spec for the cost of a theme switch.
5. Before/after screenshots of MyDefault's 9 pages under Anime and Cyberspec.
