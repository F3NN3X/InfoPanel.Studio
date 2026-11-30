# Plugin packages: architecture and rules

Widgets and themes are becoming **packages**: folders described by a manifest, which the app reads instead of carrying per-widget or per-theme code paths. Users can then build, share and publish their own, and install other people's from a file or from Themely. This document records the design and the rules that keep it safe. The format itself is [package-format.md](package-format.md).

The model follows [Dashledge](https://github.com/dgruhin-hrizn/dashledge/blob/main/docs/widget-packages.md)'s widget packages, with one deliberate difference: **no widget runs in an iframe**.

## Decisions

Decided 2026-11-30:

1. **One format for widgets and themes** (`widget.json`, `theme.json`) with one validator, the `ips-package` crate. The app's server and Themely's ingest both run it.
2. **Built-in widgets and themes become packages in format, but stay in-process** as the trusted *bundled* tier. Their components keep rendering exactly as today, so themes and kiosk performance don't change.
3. **Third-party widget code never runs in the page and never in an iframe.**
   - An iframe costs a full document, a style engine and a copy of the theme per placement, per page. A spike in Chromium (WebView2's engine) measured 44 ms to mount 8 widgets as frames, against 4 ms in-process, plus about 1 MB per frame.
   - Instead, a widget's script runs in a **QuickJS guest in one shared worker**. That's the pattern theme pack effect scripts already use (`src/looks/pack-script/`).
   - The guest returns a UI tree. The app checks it against a schema, then renders it with its own components. Themes apply fully: skins, tokens, pack CSS, treatments and ornaments.
4. **Signed `ext:` code widgets, which run unsandboxed in the page today, are deprecated.** They keep loading for one or two releases while authors convert them to scripted packages.
5. **themely.dev is the marketplace and the signer** for both kinds. It countersigns what it checked and reviewed, and publishes a signed catalog. The app verifies everything itself, with Themely's pinned keys.

## Widget tiers

| Tier | Who | Runs where | Data |
| --- | --- | --- | --- |
| Bundled | The app's own widgets | In-process React | Everything, as today |
| Declarative | Anyone | The recipe renderer, JSON only | Declared sensor `reads`, declared `data` routes |
| Scripted | Anyone | `widget.js` in a QuickJS context inside one worker. No DOM, network or storage beyond what the SDK gives it. Its output is checked, then rendered by the app. | Sensors and data pushed in, events sent back, its connector's output |
| Connector | Anyone, beside a widget | Server-side QuickJS. No files or processes, only declared hosts, with a watchdog and size caps. Credentials are added by the server and never seen. | The connection and declared hosts |

**What a scripted widget can draw.** The plan aims at as much freedom as the boundary allows:
- the whole widget kit, with layout;
- sanitized HTML and SVG, with events routed back to the guest;
- CSS scoped to the widget's box, with animations;
- a canvas drawn from checked commands;
- inputs, touch and drag;
- timers, storage and settings;
- several views and sizes;
- Dynamic Island sources and alerts;
- the package's own fonts and images.

## Rules

1. **No per-kind code in the host.** When the app needs to know something about a widget or a theme, add a manifest field, validate it in `ips-package`, and read it. Don't add another hand-kept list of ids.
2. **One validator.** Every manifest, archive and grant rule lives in `ips-package`, with a test, and in [package-format.md](package-format.md). The TypeScript side reads what the server returns. Content checks that are TypeScript today, such as a recipe's blocks or a pack's CSS, contrast and render check, stay there until they're ported.
3. **Third-party code stays in the guest.** Nothing a package ships runs in the page. Its output (UI trees, markup, CSS, canvas commands, event payloads) is checked against a schema with caps before it's rendered.
4. **A capability is a permission.** A new one needs:
   - a name in the manifest's permission list (`ips-package` `manifest.rs`);
   - its grant;
   - an install-sheet line;
   - a gate where the SDK call is handled;
   - the SDK entry and its type declaration;
   - a section in the author guide.
   An update that adds a grant asks the user again.
5. **Credentials stay in the server.** Widgets, scripts and connectors never see a key, a password or a session.
6. **Package text is text.** Titles, labels, options and descriptions are set as text, never as markup, and the validator caps their length and refuses control characters.
7. **Format changes ship app-first.** When the checker starts accepting something older apps refuse, release the app, then update Themely's checker.

## Status

The work runs in phases; the full plan is kept outside the repository.

| Phase | Scope | State |
| --- | --- | --- |
| 0 | This document and the [format](package-format.md) | Done |
| 1 | `ips-package` crate and CLI, the JavaScript signer, signed fixtures | Done |
| 2 | Built-in widgets described by `widget.json`; the per-kind lists removed | Planned |
| 3 | Built-in and user themes in the `theme.json` envelope; one trust evaluation | Planned |
| 4a | Prototype gate: a scripted widget measured against a built-in at 8, 24 and 48 placements | Planned |
| 4 | The scripted widget runtime | Planned |
| 5 | Declarative HTTP data, connections and credentials, connectors | Planned |
| 6 | Install sheet, updates, origins, `ext:` deprecation, recipes as packages | Planned |
| 7 | Themely marketplace: catalog, installs, auto-updates, pulled versions, submissions | Planned (Themely's API is built in its own repository) |
| 8 | Author guide and example packages | Planned |
