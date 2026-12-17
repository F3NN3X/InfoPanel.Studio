# Widget and theme packages: architecture and rules

Widgets and themes are becoming **packages**: folders described by a manifest, which the app reads instead of carrying per-widget or per-theme code paths. Users can then build, share and publish their own, and install other people's from a file or from Themely. This document records the design and the rules that keep it safe. The format itself is [package-format.md](package-format.md).

The file keeps its old name, `plugin-packages.md`, so links to it keep working. Here "plugin" never means a data-source plugin (an InfoPanel or Rust Panel plugin that feeds sensors) or a Rust Panel native plugin on Themely.

## Why widget ids start with `plugin.`

A widget package's id is `plugin.<publisher>.<name>`; a theme's is `theme.<publisher>.<name>`. The `plugin.` prefix is historical and means **widget**. It is a wire format: it is in every signed statement, the install folders, placements on saved screens and Themely's database, so it is not renamed. It never names a Rust Panel native plugin: Themely lists those as `kind: "plugin"` with ids like `f3nn3x.themely.fps`, and since Themely 0.62.2 `plugin` and `theme` are reserved publisher names, so a plugin's id never starts with `plugin.` or `theme.` ([themely-contract.md](themely-contract.md)). The app never lists or installs those: the catalog skips them, and `plugin.<publisher>.<name>` is the only widget id the server and the studio accept.

The model follows [Dashledge](https://github.com/dgruhin-hrizn/dashledge/blob/main/docs/widget-packages.md)'s widget packages, with one deliberate difference: **no widget runs in an iframe**.

## Decisions

Decided 2026-11-30:

1. **One format for widgets and themes** (`widget.json`, `theme.json`) with one validator, the `sidegrid-package` crate. The app's server and Themely's ingest both run it.
2. **Built-in widgets and themes become packages in format, but stay in-process** as the trusted *bundled* tier. Their components keep rendering exactly as today, so themes and kiosk performance don't change.
3. **Third-party widget code never runs in the page and never in an iframe.**
   - An iframe costs a full document, a style engine and a copy of the theme per placement, per page. A spike in Chromium (WebView2's engine) measured 44 ms to mount 8 widgets as frames, against 4 ms in-process, plus about 1 MB per frame.
   - Instead, a widget's script runs in a **QuickJS guest in one shared worker**. That's the pattern theme pack effect scripts already use (`src/looks/pack-script/`).
   - The guest returns a UI tree. The app checks it against a schema, then renders it with its own components. Themes apply fully: skins, tokens, pack CSS, treatments and ornaments.
4. **Signed `ext:` code widgets, which run unsandboxed in the page today, are deprecated.** They keep loading for one or two releases while authors convert them to scripted packages.
5. **themely.dev is the marketplace and the signer** for both kinds. It countersigns what it checked and reviewed, and publishes a signed catalog. The app verifies everything itself, with the signing keys named by Themely's key list, which Themely's pinned root key signs.

## Widget tiers

| Tier | Who | Runs where | Data |
| --- | --- | --- | --- |
| Bundled | The app's own widgets | In-process React | Everything, as today |
| Declarative | Anyone | The recipe renderer, JSON only | Declared sensor `reads`, declared `data` routes |
| Scripted | Anyone | `widget.js` in a QuickJS context inside one worker. No DOM, network or storage beyond what the SDK gives it. Its output is checked, then rendered by the app. | Sensors and data pushed in, events sent back, its connector's output |
| Connector | Anyone, beside a widget | A long-lived script in server-side QuickJS: async `fetch`, timers and WebSockets. No files or processes, only the connection and declared hosts, with a watchdog on every call and size caps. Credentials are added by the server and never seen. | The connection and declared hosts |

**What a scripted widget can draw.** The plan aims at as much freedom as the boundary allows:
- the whole widget kit, with layout;
- sanitized HTML and SVG, with events routed back to the guest;
- CSS scoped to the widget's box, with animations;
- a canvas drawn from checked commands;
- inputs, touch and drag;
- timers, storage and settings;
- several views and sizes;
- live video from the connection (streams and media files, relayed by the server);
- Dynamic Island sources and alerts;
- the package's own fonts and images.

## Rules

1. **No per-kind code in the host.** When the app needs to know something about a widget or a theme, add a manifest field, validate it in `sidegrid-package`, and read it. Don't add another hand-kept list of ids.
2. **One validator.** Every manifest, archive and grant rule lives in `sidegrid-package`, with a test, and in [package-format.md](package-format.md). The TypeScript side reads what the server returns. Content checks that are TypeScript today, such as a recipe's blocks or a pack's CSS, contrast and render check, stay there until they're ported.
3. **Third-party code stays in the guest.** Nothing a package ships runs in the page. Its output (UI trees, markup, CSS, canvas commands, event payloads) is checked against a schema with caps before it's rendered.
4. **A capability is a permission.** A new one needs:
   - a name in the manifest's permission list (`sidegrid-package` `manifest.rs`);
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
| 1 | `sidegrid-package` crate and CLI, the JavaScript signer, signed fixtures | Done |
| 2 | Built-in widgets described by `widget.json`; the per-kind lists removed | In: every folder widget has a generated `widget.json`, checked as a bundled package; `SENSORLESS` is each widget's own `meta.sensorless` (see [below](#phase-2-built-in-widgets-as-packages)). Left: `claimedPrefixes` (it covers retired plugins no widget owns) |
| 3 | Built-in and user themes in the `theme.json` envelope; one trust evaluation | In: theme packages are worn as themes (see [below](#phase-3-theme-packages)); the 13 built-in packs carried `theme.json` until they were removed from the app; they are theme packages now, `theme.f3nn3x.<name>` in F3NN3X/infopanel-themes. Packs imported on the Theme page keep `/api/packs` and its trust; merging the two trust paths on the server is still to do |
| 4a | Prototype gate: a scripted widget measured against a built-in at 8, 24 and 48 placements | Passed (below) |
| 4 | The scripted widget runtime, the package store (`/api/packages`), `plugin.*` placements, the example package and `infopanel.d.ts` | Done; the studio's console panel moves to Phase 6 |
| 5 | Declarative HTTP data, connections and credentials, connectors | In: connections and credentials (key, header, headers, query, basic, sign-in, another app's sign-in file), a saved CA certificate per connection, the `data` routes, `actions`, pictures, long-lived connectors with commands that answer, streams and media, dynamic settings and up to 20 connections per placement (see [below](#phase-5-connections-and-api-keys)) |
| 6 | Install sheet, updates, origins, `ext:` deprecation, recipes as packages; in the studio: Load unpacked, the widget's console and budget, manifest settings in the inspector, packages in the Add panel | In: the install sheet for files (`POST /api/packages?check=1`) and for Themely, updates, origin badges (Marketplace › Installed), `ext:` deprecation (a notice on the Widgets page, a conversion guide in [code-widgets.md](code-widgets.md)), Load unpacked, manifest settings in the inspector, packages in the Add panel. Also in: recipes as packages (`view.recipe`) and the Console section (a package widget's console, faults and budget on its Data tab) |
| 7 | Themely marketplace: catalog, installs, auto-updates, pulled versions, submissions | In (see [below](#phase-7-the-marketplace-in-the-app)). Themely's current key is pinned for testing and is to be rotated before release. Submissions are made on Themely |
| 8 | Author guide and example packages | In: the walkthrough ([widgets/README.md](../widgets/README.md)), the publishing guide ([publishing-packages.md](publishing-packages.md)), the theme pack guide's publishing step, and three examples (`widgets/example`, `widgets/proxmox-nodes`, `themes/example`), downloadable as ZIPs from Marketplace › Developer |

## Phase 4a: the prototype gate

`src/widgets/scripted/` is the runtime, prototype-shaped but meant to grow into Phase 4:
- one module worker and one QuickJS runtime per widget kind, shared by its placements (`guest.ts`, `worker.ts`);
- steps batched per microtask, with only changed readings sent (`host.ts`);
- a checked UI tree (`schema.ts`), drawn with the kit through `templateModule` (`render.tsx`, `ScriptedWidget.tsx`, `module.ts`).

`src/dev/widget-bench/` puts N placements of one widget on a page. A stand-in Data API stream feeds the real sensor store, moving every numeric reading on each message. `tools/bench/widgets.mjs` drives it in Chromium, the engine WebView2 runs. Built-in is CPU Monitor with its threads off, which is what the scripted CPU widget draws. Built-in, bars is its default.

Results on 2026-11-30: headless Chromium 159 on Linux, a 2560 × 720 viewport, the median of 3 runs. The raw numbers are in `tools/bench/results/2026-11-30-phase-4a.json`.

| Placements | Mode | Page switch, ms | CPU at 1 Hz, % | CPU at 10 Hz, % | Memory (PSS), MB | Guest per batch, ms |
| --- | --- | --- | --- | --- | --- | --- |
| 8 | built-in | 21.9 | 4.0 | 34.6 | 134 | |
| 8 | scripted | 31.5 | 2.3 | 16.6 | 136 | 3.7 |
| 8 | built-in, bars | 64.0 | 68.1 | 182 | 237 | |
| 24 | built-in | 49.9 | 7.6 | 66.4 | 167 | |
| 24 | scripted | 50.7 | 3.4 | 32.2 | 171 | 8.6 |
| 24 | built-in, bars | 101.6 | 8.4 | 66.4 | 186 | |
| 48 | built-in | 76.6 | 11.9 | 119 | 194 | |
| 48 | scripted | 81.7 | 6.5 | 57.0 | 209 | 17.2 |
| 48 | built-in, bars | 155.5 | 12.4 | 118.8 | 251 | |

**Reading the results:**
- **Page switch.** The scripted widget is within 2% of the built-in at 24 placements and 7% at 48. At 8 it is about 10 ms slower. That is a fixed cost: the first tree comes one worker round trip and a frame after mounting, and the shell shows meanwhile. It does not grow with the page.
- **CPU.** The browser's CPU, worker included, is about half the built-in's at both rates. Part of that is real: each placement's work runs in the worker, and only changed readings cross over. Part of it is what each widget does per message, so the result should not be read as "scripted is faster than built-in". It does show the design adds no load.
- **Memory.** 2–8% above the built-in: the QuickJS runtime and each placement's state.
- **Guest time.** Each batch takes about 0.36 ms per placement, off the main thread. At 10 Hz and 48 placements that is about 17% of one core in the worker.
- **Built-in, bars at 8 placements.** CPU Monitor's default threads view costs 68% CPU at 1 Hz in large boxes: 32 core bars, each with a 700 ms transition. That is a built-in widget to look at, unrelated to this gate.

**Gate:** the scripted tier stays within 15% of the built-in on page switch at 24 and 48 placements and on memory, and uses less CPU. **Passed**, with the fixed first-tree latency noted.

**Still to measure:**
- WebView2 on Windows, InfoPanel's kiosk, with GPU compositing;
- a 60 fps canvas guest;
- theme-switch latency.

The 4a harness has no canvas node or theme switch yet; both come with Phase 4.

## Phase 4: what a widget package can do now

- **Place it:** install a package (`POST /api/packages` with a ZIP or files), or load a folder unpacked (`POST /api/packages/unpacked`). Then place its id, `plugin.<publisher>.<name>`, on a screen.
- **Edit it live:** an unpacked folder is served in place, and its placements reload about 2 s after a save.
- **What it reads:** the server checks a package with `sidegrid-package` on every list and file read. The widget sees only the readings its `reads` name.
- **The author API:** `widget.define({ init, update, view, on, every, tick })` and `h()`, with `widget.act`, `widget.command` and `widget.offer`. The full API is in `widgets/example/infopanel.d.ts` (a connector's in `widgets/example/connector.d.ts`), and `widgets/example` shows most of it.
- **What it can draw:**
  - text, box, grid, metric, ring, bar, spark, stat, icon;
  - package images, and pictures from the connection or a connector host (`source:`);
  - video (`stream:` and `media:` sources, relayed by the server);
  - free markup, with a `style` attribute held to an allow-list;
  - a canvas;
  - button, toggle, slider, select (list or segmented) and input;
  - its own scoped CSS, with animations, `@container` queries on its box and its own fonts (`@font-face`).

**Benchmark on Windows.** Build the bench with `VITE_WIDGET_BENCH=1 npx vite build --outDir dist-bench`. `tools/bench/widgets.mjs` reads CPU and memory from `/proc`, so on Windows drive the page by hand or from Playwright:
- `?widget-bench&mode=builtin|scripted&n=48&hz=1` compares CPU Monitor with the scripted CPU widget.
- `?widget-bench&mode=package&n=48&pkg=plugin.example.gpu-temps`, served by sidegrid-server with the example loaded unpacked, runs the full package path.
- `window.__bench.switchPage()` times a page switch. `window.__bench.guestMs()` gives the guest's time per batch.

## Phase 7: the marketplace in the app

**The server** (`crates/sidegrid-server/src/marketplace.rs`, routes under `/api/marketplace`):
- **The catalog:** fetched from themely.dev through the guarded client (its host only, no redirects, capped bodies) and verified
  with `sidegrid-package` against Themely's signing keys, a sequence no lower than the highest seen, and its expiry. A signature from
  another rebuild behind the CDN is fetched again by `X-Catalog-Sequence`; otherwise the last good catalog stays. Listings of a
  kind the app doesn't install (Rust Panel plugins) are skipped.
- **Themely's keys** (`crates/sidegrid-server/src/themely_keys.rs`): the app pins only Themely's root (`ROOT_KEYS`), which signs the
  key list (`keys.json`). The list is fetched at start, every six hours and once when a signature names an unknown key, verified
  over its exact bytes, kept in `DATA_DIR/themely-keys.json` (+ `.minisig`), and its keys minus `revoked` sign the catalog, the
  revoke list and the statements. `FALLBACK_KEYS` (`ACE656E8D1ADA8FA`) stands in only until a list has been accepted.
- **Installs and updates:** one path (`install_version`) for the studio's Install and Update and for automatic updates. It checks
  `minAppVersion`, the ZIP's SHA-256 against the catalog, the grants `sidegrid-package` computes against the listed ones, and Themely's
  statement (stored beside the package as `themely.json`), which must make it Verified or Checked.
- **Automatic updates:** on unless turned off (`POST /api/marketplace/settings`), a couple of minutes after start and every six
  hours, for packages installed from the marketplace. An update that adds no grant installs; one that adds a grant waits for the
  user (`newGrants`). `POST /api/marketplace/updates` checks now. Every package installed from the marketplace gets a result in
  `results` (`status`: `current`, `available`, `needs_approval`, `updated`, `failed` with `error`, or `skipped` with a `code`
  and `reason`: `held`, `unverified`, `not_listed`, `unreadable`, `needs_newer_app`) and `summary` totals them
  (`checked`, `current`, `available`, `needsApproval`, `updated`, `failed`, `skipped`, `complete`). `complete` is false when the
  catalog couldn't be read or isn't current, or anything failed; an answer without `summary` says nothing about what is current.
  The last attempt is kept in `marketplace.json` as `lastCheck` and the last complete check as `lastGoodCheck`, which a failed
  attempt leaves alone.
- **Ownership follows the installed bytes:** `marketplace.json` records `installed.<id> = { version, manifestSha256 }`, the hash
  of the signed manifest of what the marketplace installed (it covers every file). A package is the marketplace's to update only
  while the installed folder still has that hash. Removing it, or installing a file with other bytes under the same id, ends
  the claim at once; installing the identical bytes keeps it. A package that can't be read right now (a file locked, say) keeps its record and is skipped as `unreadable` until it reads again; only a confirmed absence or other bytes end the claim, and a packages folder that can't be listed ends nothing. An install and a check never run at once, and an automatic update replaces the folder only if it still has the bytes it was judged on. A folder under test with the same id holds the claim (`held`:
  nothing updates meanwhile) and forgetting the folder restores it. An install writes `pending` first and records the hash
  when it is in place; at launch and at each check a pending install whose bytes are installed is recorded, so a stop
  in between loses nothing. A record from an older build (a bare version) is adopted when the installed package carries Themely's
  countersignature at that version; otherwise it is `unverified`: shown, kept working, never replaced by a check, and updatable
  by hand from its listing.
- **Pulled versions:** every version the catalog pulls is recorded, whether or not the record has that package as installed, and a
  signed package of that id and version is turned off (Revoked). It stays off with no network.
- **A record that can't be read** is never written over. While `marketplace.json` can't be opened, or is damaged (cut short, not JSON),
  nothing installs or updates from the marketplace, its settings answer 503 with `code` `record_unread`, and no copy that waits is put
  back, because nobody can tell whether it was pulled. It is logged once. One that can't be opened is read again next time. For a damaged
  one the view has `recordDamaged` and the page offers **Start a new record** (`POST /api/marketplace/record`), the only thing that replaces
  it. While the record isn't known, the versions the catalog in memory pulls are turned off and, until a current catalog is in memory, those
  that can still be read in a damaged record.
  - It needs Themely's current catalog, which names the pulled versions: an expired one is refused (409 `expired`), and so is one older
    than the catalog in memory or the sequence that can still be read in the damaged file (502). What is read from the damaged file only
    keeps versions off; nothing is let in because of it.
  - It keeps the damaged file as `marketplace.json.corrupt-<time>` and turns automatic updates off.
  - It forgets which packages came from Themely, so each of those updates by itself again only after it was updated or installed here
    again. Later pulls reach them all the same. A pull that only the damaged file names is dropped: a current catalog names every one. It
    is kept when the sequence can't be read there, since nothing tells then that the catalog isn't an older one.
- **Sign-in for paid packages:** RFC 8628's device flow (`/api/marketplace/account`, `…/signin`, `…/poll`), `client_id`
  `infopanel-studio`, `download` scope only. The token is kept in an owner-only file in the user's folder
  (`themely-signin.json`, next to `agent-hook.key`) and sent only with downloads, to Themely's host.
- **Display data:** `GET /api/marketplace/details?id=` proxies Themely's unsigned `GET /packages/{id}` (text, and links on
  Themely's host only). Each listing's downloads, rating, price and release date are kept for an hour and sent with the
  catalog view (`stats`), filled a few at a time within a short budget, since Themely has no bulk endpoint. They order and
  decorate the list; trust never depends on them.

**The studio** (`src/components/marketplace/`): a **Marketplace** item in the sidebar, the command palette and the phone's More.
- **Browse:** search, kind and show filters, a sort (Recommended, Most downloaded, Top rated, Newest, Name), list and grid views
  (both remembered per viewer), and a Popular row and badge for the most downloaded.
- **A package's page:** description, author, price and rating, review level, size and changelog, and what it can do (grants in
  words, the ones that reach the network marked). Install shows the grants first; an update shows only what it adds.
- **Updates bar:** Update automatically, Check for updates, Update N, and when it last checked. Pulled versions say why.
- **Developer:** loads a package folder unpacked (a native folder picker, `pick_package_folder`, or a pasted path), lists each
  folder's trust and problems, places its widget, and shows the sign, check and pack commands.
- **The Add panel** now lists installed and unpacked widget packages with the other widgets (`recipe-item.ts`, `packageItem`).

**Submitting from the app:** a folder under test has **Package for Themely…** (Marketplace › Developer): a checklist (it passes,
it is signed, what it asks for, the publisher in its id), **Save ZIP** (`POST /api/packages/<id>/pack`: the folder as the check
read it, from this computer only) and a link to Themely's Author settings › Packages, where the ZIP is submitted.

**The revoke list** (`revoked.json`, `pack_revocation.rs`) is fetched now and checked with the same signing keys as the catalog.
Of the contract's "Changes needed" list ([themely-contract.md](themely-contract.md), Themely's
mirrored document), items 1 to 5 are done in the app; item 6 (theme content checks on Themely's server) is Themely's. Packs imported
on the Theme page keep their own signature scheme (`pack_trust.rs`, the `pack.minisig` domain) so packs signed for it still
verify; theme packages use `sidegrid-package`'s, and the studio shows both in the same badges.

## Phase 3: theme packages

- **Worn like any theme.** A theme package in the package store (from Themely, a file or a folder under test) is read by
  `src/looks/package-themes.ts`, checked with the pack rules in `user` mode (`validatePack`, on every read), and registered under
  its package id, `theme.<publisher>.<name>`, which a level's `lookId` names. Its CSS URLs and fonts are served from the package
  store (`scopePackCss`'s `base`, the loader's `USER_BASE`). A screen that names one registers it as the config is read
  (`userLookIds`, `withUserPacks`).
- **Ids.** The Look and pack inside keep their files' plain ids; the loader checks them as `<publisher>-<name>` (so no package can
  take the id of Classic or a skin) and wears them as the package id. A theme with no `pack` gets the smallest pack that holds its Look.
- **Trust.** A package that is changed since signed, pulled or no longer passes isn't registered, and what wore it draws Classic.
  Its badge reads the package trust in the packs' words (Themely's automated check is "signed, not reviewed").
- **Scripts.** A theme package's effect script runs only when Themely reviewed or checked the package (the install sheet showed its
  `script` permission), or when it is the user's own folder under test, and only while pack scripts are on
  (`pack-script/package-scripts.ts`). A package only a publisher signed keeps its script off: there is no consent route for
  packages yet.
- **The Theme page** lists theme packages under Yours (From Themely, Theme package, Local folder (testing)); removing one deletes it
  from the package store and puts what wore it back on Classic. A folder under test is read again every couple of seconds while
  it is registered.
- **No built-in packs.** The app used to ship 13 theme packs (`src/looks/packs/<id>/`, each with a `theme.json`) and level-1
  sample themes made from them. They were removed: they are theme packages now, in the F3NN3X/infopanel-themes repository
  (`themes/<name>`, ids `theme.f3nn3x.<name>`), installed from the Marketplace or with Import a pack. Classic and the skins stay
  in the app; a screen that saved a removed pack's id (`lookId` `"field-kit"` and the like) draws Classic, and a pack you import
  may now take a plain name one of them had. Copies of the 13 stay in `tests/fixtures/packs/sample` as test data.
- **The example**, `themes/example`, is checked by the same test as `widgets/example`.

## Phase 6: managing packages in the studio

- **Marketplace › Installed** lists every package in the store with where it came from and how far it is trusted (From Themely,
  reviewed; From Themely; Signed by …; Unsigned file; Local folder; Changed since signed; Pulled; Refused), what it may do, Add
  to screen and Remove (Stop testing for a folder).
- **Remove names the copy the list showed:** `DELETE /api/packages/<id>?origin=<origin>&manifestSha256=<hash>`, both as
  `GET /api/packages` gave them (`none` for a package listed without a hash). When another copy is under that id by now (another
  window stopped testing a folder, and the installed package it covered is back) or either is missing, the answer is 409 with
  `code` `package_changed`, nothing is removed and the Marketplace's record stays. The studio shows why and reads the list again.
- **A store that can't be read says so.** `GET /api/packages`, `/api/packs` and `/api/widgets` answer 503 with `code`
  `store_unreadable` when the store's folder, what an entry in it is or the list of folders under test can't be read: that is not an
  empty store. No folder yet is an empty list. Installs and removals get the same answer, and the files are left as they are.
  `GET` and `PUT /api/widgets/code` (the code widget switches) answer it too while their file can't be read, and so do a code widget's
  files: which ones are off isn't known then.
- **One package that can't be read** (a file another program holds, say) is an entry of its own with `"unreadable": true`, and the others
  are listed as usual. It isn't gone and it isn't refused: the Marketplace's record of it stays, and a theme that is worn stays worn.
  In `/api/packages` the entry has `problems` too, as a package that was read and refused does; in `/api/packs` it is `{ id, name, size }`
  with the id as its name; in `/api/widgets` its `trust` is a refusal that says so. Installing another version of it is refused until
  it reads, since nobody can tell who signed it. Removing it works, with `origin=import&manifestSha256=none` for a package; once it
  reads again that is 409, and the list is read again. Removing it takes its waiting copies with it.
- **Copies that wait.** A crash in an install, an update or an uninstall can leave a package set aside and nothing in its place. The next start puts
  back the newest copy that passes its checks, when it's certain which that is and the user would be asked nothing new
  ([security.md](security.md#recovering-a-store)). Otherwise every copy is kept, and the header `X-Recovery-Pending` on the store's
  list names the ids (comma-separated). Installing the package again settles it, and so does deleting it: for a package with
  `origin=pending&manifestSha256=none`, for a pack or a stored widget with its usual `DELETE`.
- **Putting a copy back** (packages). `GET /api/packages/<id>/copies` lists the copies that wait: `manifestSha256`, `copySha256`, `name`,
  `kind`, `version`, `grants`, `trust`, `problems` and `installedAt`, and `"unreadable": true` for one that can't be read right now, which
  may be whole. `POST /api/packages/<id>/restore?manifestSha256=<hash>` puts one in
  place under an install's guard and with an install's refusals (its files, a pulled version, another signer, the limits), and answers as
  an install does. An unsigned copy is allowed, because the user asks for it. Two copies can have the same manifest and other
  signatures, so `copySha256` (every file) says which; without it, two such copies are 409. Marketplace › Installed shows a row for each
  package that waits, with Put back… for each copy that could run, behind a sheet like the install sheet, and Remove… for all of them,
  which asks first. A stored widget that waits has a row there with Remove… only, and an import that its kept copies refuse says so.
  Packs have the header only.
- **Install from file…** sends the ZIP to `POST /api/packages?check=1` first: the server checks it with `sidegrid-package` and answers
  with what it is, who signed it, its grants and what is installed under that id now, writing nothing. The install sheet lists the
  grants (only the new ones when it replaces an installed version) and installs on Install.
- **Manifest settings in the inspector:** a package's `settings` become rows of its placements' Content tab, under Options
  (`src/widgets/scripted/package-settings.ts`), learned when the package loads or when one is selected. The inspector now looks a
  module up among the ones made on demand (`recipeModule`) and draws again when one learns its rows (`useModulesVersion`), so a
  recipe's and a code widget's options show there too. A `multi` value is stored comma-separated and reaches the guest as a list.
- **Recipes as packages.** A widget package whose `view.recipe` names a `recipe.json` (the declarative tier) is drawn by the recipe
  renderer (`src/widgets/scripted/package-recipe.ts`): the recipe is checked with the recipe rules under a legacy manifest made
  from it, its id `recipe:<publisher>-<name>` so it never takes a stored recipe's place, and its pictures come from the package
  store. Its options are the inspector's rows, as a stored recipe's are. Stored `recipe:` widgets keep working as they are.
- **Console.** A package widget's Data tab has a Console section: what its script and its connector wrote with `console`, why its
  guest or connector stopped or its stylesheet was left out, and its budget (the median and slowest step against the 4 ms step budget, [package-format.md](package-format.md#what-the-view-adds)).
- **`ext:` code widgets** show a notice on the Widgets page that they are being retired; [code-widgets.md](code-widgets.md) says how
  to convert one to a widget package.

## Phase 5: connections and API keys

- **The server** (`crates/sidegrid-server/src/connections.rs`): `/api/connections` saves a package's connections (address, username,
  type, a CA certificate to trust, or whether to accept the server's own certificate); the credential is sealed by `vault.rs`
  (Windows DPAPI for this account; elsewhere an owner-only file) in `connections-secrets.json` and never returned.
  `/api/sources/<package>` fetches the manifest's `data` routes on a connection, each at most every `every` seconds, adding the
  credential in the form `sources.auth` names (`bearer`, `basic`, a header with `format`, several `headers`, a query parameter, a
  `login` that signs in and keeps the session, or a `file`: another app's sign-in file under the user's home, read at each request
  and sent to its one origin). A `login` session is a cookie or a token, made again after 20 minutes or once when refused, and
  dropped when the connection is saved again; a refused sign-in waits 15 s before the next. `/api/sources/<package>/actions/<id>`
  sends an action with its `{name}` placeholders filled from plain values. Requests go only to the connection's origin, never
  follow redirects, time out after 15 s and are capped at 8 MiB; an answer that echoes the credential has it blanked. A saved CA
  certificate is the only one the connection trusts for `https`.
- **Connectors** (`crates/sidegrid-server/src/connector.rs`, `connector_prelude.js`): a package's server-side JavaScript in QuickJS
  (`rquickjs`), for what data routes can't do. One long-lived instance runs per package and set of connections, on a thread of
  its own (32 MiB, 512 KiB stack, 2 s on every call into it), from the first read until two minutes after the last; one that
  stopped starts again no sooner than 30 s after it last started. The prelude gives it web-shaped `fetch` (async, at most 8 in flight),
  `WebSocket` (at most 8), timers (at most 64; an interval at least 100 ms) and `console`, over one host call it then removes.
  `fetch` and `WebSocket` reach the placement's connections through `connections.rs` (signed; the script never sees the key) or a
  declared host; `connector.emit` gives the widget `ctx.sources.connector`; `connector.onCommand` answers the view's
  `widget.command`; `connector.storage` is JSON in `DATA_DIR/connector-storage`. Its console lines and errors are at
  `/api/sources/<package>/log`, shown in the widget's Console. The API is `widgets/example/connector.d.ts`.
- **Several connections**: a placement keeps up to `sources.max` (20) connection ids (comma-separated in `settings.connection`,
  in order); PackageWidget polls each, the guest gets the first's as `ctx.sources` and all of them as `ctx.connections`, and
  `widget.act`'s third argument picks the one an action goes to. A connector gets them all at once. Pictures come from the first.
- **Pictures** (`images` grant): an `image` node's `src: "source:<path>"` (or `source:https://…` on a connector host) loads
  through `/api/sources/<package>/image`, when it matches the manifest's `images` patterns and the package asks for the `images`
  permission; PNG, JPEG, WebP or GIF only, 4 MiB.
- **Video** (`stream` and `media` permissions): a `video` node's `stream:<id>?name=value` or `media:<path>` is relayed by
  `/api/sources/<package>/stream/<id>` and `/media`, with the credential added and the page's `Range` passed on, at most 8 at
  once. A `websocket` stream isn't relayed: the connector reads it.
- **Dynamic settings**: a `choice` or `multi` marked `"dynamic": true` takes its options from `widget.offer`
  (`package-settings.ts`), and `update` runs when settings change.
- **The guest** gets the answers as `ctx.sources` and asks for actions with `widget.act` (infopanel.d.ts); the host forwards them
  and `PackageWidget` polls at the fastest route's pace, and again after an action.
- **The studio**: the Content tab's **Connection** section (`src/components/marketplace/connection-section.tsx`) picks or makes a
  connection in the package's `setup` texts; the key field is write-only. The placement stores the connection's id
  (`settings.connection`).

## Phase 2: built-in widgets as packages

- **`widget.json` per folder.** `tools/widgets/generate.mjs` writes `src/widgets/<folder>/widget.json` from the folder's `meta.ts`
  (id, title, description, category, tags, sizes, `reads`, `view.component: "widget.ts"`); `npm run widgets:gen` refreshes it
  and `tests/widgets/generated.test.ts` fails when it is stale. `sidegrid-package`'s tests check each as a bundled package with its
  `widget.ts`. A partial key prefix in `meta.prefixes` (Steam's `…Profile.game_`) is written as its namespace, the format's form;
  the app's reads still come from `meta.ts`.
- **No `SENSORLESS` list.** A widget that draws without sensor keys says so in its own `meta.ts` (`sensorless: true`);
  `templateModule` reads it, and `SENSORLESS` is filled from the metas as their modules are made.
- **Server roles.** A widget whose setting the server reads says so in its `meta.ts` (`roles: { places: "place" }`,
  `roles: { host: "host" }`); the generator writes those settings, with `role` and the `weather` or `ping` permission, into its
  `widget.json`, and the server's table (`crates/sidegrid-server/src/widget_roles.generated.rs`), which `weather.rs` and `ping.rs` read
  instead of naming `HourlyWeather` and `Ping`.
- **Left as it is.** The rest of the settings schema, the inspector and the presets stay in `widget.ts` (the format's `settings`
  can't say all of it yet). `claimedPrefixes` stays: it keeps retired plugins' keys out of "Other sensors", and no widget owns them.

