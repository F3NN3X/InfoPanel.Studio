# Security model and review

How the desktop app and the dashboard server are protected, the review done for 1.3.0-beta.10 against Microsoft's
[WebView2 security guidance](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/security) and Tauri 2's
security model, what was fixed, what was decided, and what is deferred.

## Trust model

- **This computer** is trusted: the Studio window, the Settings window and anything on loopback.
- **The local network** (only when Settings › Server › listen is "local network"):
  - can **read** the dashboard (kiosks, config, sensors) and use **control** (`/api/control/*`: Stream Deck, kiosk
    page switching);
  - can **write** config and integrations, upload media, and edit the library and canvases **only when "Allow editing
    from other devices" is on** (off by default; the desktop sets `ALLOW_REMOTE_EDIT=1` and `ALLOW_REMOTE_UPLOAD=1`).
    Off, those writes get a JSON 403 and a Studio opened on another device shows a read-only banner.
  - The guards (Host allow-list, Origin/`Sec-Fetch-Site` checks, custom headers, JSON content type) stop a web page in
    someone's browser from writing (CSRF, DNS rebinding). They are **not authentication**: with editing allowed, any
    program on the LAN can write.
- **The studio in a browser** (Settings › General › Open the studio in: Microsoft Edge or the default browser) is an
  ordinary page on the server's origin: it has no IPC, and other tabs and sites in that browser are other origins. The
  request guard refuses their writes (a no-cors fetch, a CORS fetch with the write headers, a form post); the e2e spec
  `cross-origin-writes.spec.ts` tries each.
- **Web pages loaded inside widgets** (Web Page frames, images, fonts) are untrusted and never get IPC.
- Same-user local software is out of scope (it can already read and write the data folder).

## Desktop shell (Tauri 2)

- **Capabilities.** App pages (`tauri.localhost`) use `src-tauri/capabilities/default.json`. The Studio and Settings
  windows load the server origin (`http://127.0.0.1:<port>`) and get runtime capabilities per window label and origin
  (`control.rs`): the Studio the app commands it calls (`STUDIO_PERMISSIONS`), Settings its own set (`SETTINGS_PERMISSIONS`).
  Tests assert dangerous commands stay out of the Studio set. Of touch, the Studio only reads the panels' state and the
  touchscreens (`touch_view`, `touch_screens`) for Screens' display cards; setting up, pairing, calibrating and the driver
  stay in the Settings window. The origin is always loopback, even in LAN mode, so LAN pages never reach IPC.
- **Navigation.** `nav::is_allowed_nav` allows only app pages, `about:blank`, same-origin http outside `/api/*` and
  same-origin `blob:`. New windows are denied; http/https/mailto links open in the system browser (rate-limited).
- **Links.** The opener plugin's injected link handler is off (`open_js_links_on_click(false)`); `target=_blank`
  links go through `on_new_window`. (Before beta.10 they failed with "plugin:opener|open_url not allowed by ACL".)
- **Devtools.** The `devtools` feature ships (debug mode needs it), but `open_devtools` refuses unless debug mode is
  on, and the Diagnostics button shows only then.
- **CSP for app pages** (`tauri.conf.json`): `default-src 'self'`, `object-src 'none'`, `base-uri 'none'`,
  `frame-ancestors 'none'`, IPC in `connect-src`; only `style-src 'unsafe-inline'` is soft.
- **Updater.** Signed (minisign) over HTTPS GitHub URLs; CI fails without the signing secret.
- **Browser arguments.** wry's defaults, plus a remote-debugging port only in debug builds, with
  `SIDEGRID_CDP_PORT`. No `--disable-web-security`, host objects or initialization scripts.

## Server

- **Security headers** (`crates/sidegrid-server/src/security_headers.rs`):
  - HTML: a CSP with `script-src 'self'` (no inline script; the build emits none), `object-src 'none'`,
    `base-uri 'none'`, `connect-src` allowing http/ws (the Data API may be on another port or host, and Tauri IPC is
    `http://ipc.localhost`), `frame-src` http/https (Web Page widget), `style-src 'unsafe-inline'` (React style props).
  - `frame-ancestors 'self'` only for `?studio`, `?settings` and `?qa`: the Studio, Settings and Widget QA can't be
    framed by other sites; kiosk pages stay embeddable (e.g. a Home Assistant panel).
  - `X-Content-Type-Options: nosniff` everywhere; `Referrer-Policy: strict-origin-when-cross-origin` on HTML
    (YouTube embeds refuse to play without a referrer) and `no-referrer` elsewhere.
- **Widget QA** (debug mode only; `crates/sidegrid-server/src/qa_notes.rs`, `qa_channel.rs`, `qa_images.rs`, `qa_mcp.rs`): `/mcp`, the
  notes, the Claude channel and the images routes answer a loopback peer with a loopback `Host` only, and an `Origin`, when there is
  one, must be a loopback `http` origin on the server's own port or, in a debug build only, the Vite dev server's (5173, which proxies
  `/api` to it; a release build refuses it, as 5173 is any other project's Vite): a page of another local server is refused (403), as is any remote origin (the MCP spec's DNS-rebinding rule). Cross-site
  `Sec-Fetch-Site` is refused; every page route needs `X-QA-Notes: 1`. Writes (a note, a command's answer, a confirm, an image) need
  `Sec-Fetch-Site: same-origin` plus an `Origin`, which a plain HTTP client does not send; the dev notes writer and the dev image
  writer (`src/qa/data/notes-dev.ts`, `src/qa/capture/images-dev.ts`) hold the same rule against the dev server's own origin, and
  answer a loopback peer only (as does the dev capture, `src/qa/capture/shot-dev.ts`, which also shoots the dev server's own address
  and one capture at a time). Images are whole PNGs that decode, of at most 1920 px and 1 MB, stored by SHA-256 in `qa-images`, with a
  50 MB folder cap that makes room by removing the oldest images no note or proposal names; the server never decodes a PNG that
  declares over 8192 px a side or 40 Mpx. A proposal keeps at most 8 frames of a key, an image's name and px, in 32 KB. `/mcp` has no authentication:
  any local process can call it, which is accepted for a debug tool.
- **Widget QA's hidden capture window** (`src-tauri/src/qa_window.rs`): Widget QA itself opens in the system browser; on Windows the app keeps a hidden, never shown window for the agent's pictures, which may load the server's
  origin only, and only `/?qa…` of it (any other page opens in the browser). Its runtime capability grants `qa_capture` alone, to that
  window's label; the command also refuses any other window, any page of it but `/?qa…` and debug mode off, and checks the rect
  (inside the window, at most 4096 x 4096 device px, no capture beyond the viewport). The window is not zoomed. No page can show or focus it: the studio window has no command for it.
- **Remote edits** (`remoteEditRefusal` in `crates/sidegrid-server/src/request_guard.rs`): `POST /api/config`, `PATCH
  /api/config/settings`, `PUT /api/integrations` from non-loopback peers need `ALLOW_REMOTE_EDIT=1`. Assets, library
  and canvases already needed `ALLOW_REMOTE_UPLOAD=1`. Agent posts, stats, installed-profile routes and the studio
  preferences (`GET`/`PUT /api/studio-prefs`, whose write also takes the config write headers) are loopback-only.
- **Image proxy** (`crates/sidegrid-server/src/proxy.rs`): images only, SVG refused, `nosniff`, manual redirects with a hop limit, and
  since beta.10 it connects through the calendar's guarded lookup (`crates/sidegrid-server/src/calendar.rs`, with `blockLan`), so
  private, link-local, loopback and metadata addresses are refused on the first URL and every redirect, including IP
  literals and IPv4-mapped IPv6. It sends `user-agent: Sidegrid`.
- **Calendar and font proxies**: connect-time address pinning and size caps; the font proxy is pinned to Font
  Squirrel and its https font hosts.
- **Weather by place** (`crates/sidegrid-server/src/weather.rs`): the server, never a page, asks Open-Meteo for the places
  recipe widgets show, through the guarded client pinned to `api.open-meteo.com` and `geocoding-api.open-meteo.com` (an
  exact host list, then the address guard with `blockLan`). Only places stored placements reference are fetched, at most
  every 15 minutes, under one cap of 300 provider calls an hour; place search (`GET /api/weather/places`) is this machine's
  unless `ALLOW_REMOTE_EDIT=1`, 20 a minute. No key, no account, nothing about the user but the place.
  `WEATHER=off` turns it off.
- **Ping** (`crates/sidegrid-server/src/ping.rs`): the server connects to the host and port that stored Ping widgets name in
  their own settings, and to nothing else: no request carries a host (`/events/ping` only streams readings), so no page can make
  the server try one and nothing is scanned. A host must be a plain name or an address (no scheme, path, port or credentials in
  it). A probe is a TCP connect that is closed at once, sending and reading nothing, so it carries no data either way; an address
  on this computer or the LAN is allowed because the person typed it. At most 8 hosts, each once per 2 to 60 seconds (5 by
  default), 240 probes a minute in all, 2 seconds to answer. `PING=off` turns it off.
- **Widget packages** (`crates/sidegrid-server/src/widgets.rs`): recipe and code widgets a user imports are stored under
  `DATA_DIR/widgets/`, one folder per package, and served and nothing more: a key and a file name are matched against strict
  patterns before a path is built, a file must stay inside its folder (links are never followed), and a folder whose files are
  not exactly the manifest's, byte for byte, is not a package. Limits: 512 KB a package, 256 KB a file, 32 files, 64 packages.
  Files are served typed by extension, `nosniff` and with a CSP that allows nothing. Writes (import, remove, the code-widget
  switches) need the `X-Dashboard-Widget: 1` header and come from this computer unless `ALLOW_REMOTE_UPLOAD=1`.
  `USER_WIDGETS=off` turns the whole store off. A recipe holds no code; the studio's validator checks it on import and the
  kiosk checks it again on every load. A code widget needs a signature (below).
- **The program in front** (`crates/sidegrid-server/src/foreground.rs`, profile auto-switch): on Windows the server reads the
  foreground window's program once a second (`GetForegroundWindow`, then `QueryFullProcessImageNameW` with limited query
  rights), only while a profile has `autoSwitch` rules, and never its own windows. It keeps the file name only, never the
  path or the window title, and publishes it in the control state (`front`, read by every kiosk the server serves) only
  while a rule exists. No route accepts it from outside; `POST /api/control/auto` (pause, resume or lock) is a control
  write with its usual guards.
- **Uploads**: per-type limits, magic-byte checks, a quota, two in flight; SVG assets are served with a sandbox CSP.
- **SVG sanitising** (`crates/sidegrid-server/src/svg_sanitize.rs`): every SVG the asset store keeps is sanitised before it is
  stored, so a copy that leaves the server (a profile file's images, a Library export) carries nothing that runs or reaches
  out when it is opened elsewhere. Dropped with everything inside them: `script`, `foreignObject`, `iframe`, `object`,
  `embed`, `audio`, `video`, `canvas`, `handler`, `listener`, any element in another namespace (a prefix, or an `xmlns` other
  than SVG's) and an animation of a link. Dropped attributes: event handlers, `xml:base`, and a link that is not `#…` or an
  embedded PNG, JPEG, GIF or WebP. CSS is checked, never cut (cutting could stitch the text around a removed piece into a
  new one): an attribute value or a `<style>` with `@import`, a `url(…)` that leaves the file, another loading function
  (`image-set(`, `src(`, `element(`, …) or a CSS escape is dropped whole. A `<style>`'s text and CDATA are joined and
  checked once, as the browser joins them, and a `<style>` holding a comment or an element is refused, so no CSS can be
  split across parts to get past the check. Character references are decoded
  before these checks, as the parser reads them, at any length; one that can't be resolved refuses the file. The DOCTYPE
  is read in the prologue only and goes after its plain internal entities are written in (Illustrator declares its
  namespaces that way), each write measured first so the text never passes 256 KB; an external, parameter or markup
  entity is refused. Processing instructions other than the XML
  declaration go. What can't be read is refused (415), never stored as it came. A clean file comes back byte for byte, so its
  id never changes. It is still drawn only through `<img>` and served under the sandbox CSP: sanitising is the second line.
  User packs keep their stricter allow-list (`src/looks/pack-safety.ts`), which refuses an unsafe SVG rather than cleaning it.
- **User pack CSS** (`src/looks/user-css.ts`, `crates/sidegrid-server/src/packs.rs`): read by an allow-list grammar on every load,
  checked by a render check at import and signed by the server only after it. It paints the documented `data-part` slots
  and never moves, sizes or hides a real element: shapes (`clip-path` of `inset()`/`polygon()`, gradient and pack-file masks,
  radii, `border-image`), a border style and colour with no width, `--pack-*` lengths held to the cap of every property that
  reads them, and `::before`/`::after` decoration, whose box the app pins as `position: absolute` with `pointer-events: none`
  and must stay inside its element. The render check refuses a clip, mask or pseudo-element that hides or covers text (a
  pack-file mask is decoded and its alpha sampled over each text box; one that cannot be loaded or read is refused), and any
  border whose width differs from the page without the pack's CSS. Each text is measured over the part of its box the page
  shows without the pack too (its card and every box above it that hides its overflow; a box that scrolls is not one), and a
  mask may leave a text 5 % less than it had without the pack (the same mask read over a box a pack's face moved a pixel), so
  neither moves the floor for text anyone can see. A `url()` may name
  only one of the pack's own files (no scheme, root path, `..`, backslash, query or fragment, also after percent-decoding);
  the app rewrites it to the pack's route, `/api/packs/<id>/<file>`, which serves it under the sandbox CSP. The server
  refuses to sign CSS holding a backslash, `<`, an at-rule other than `@keyframes`, `image-set(`, `src(` or a `url()` that
  leaves the pack. `letter-spacing` (up to 0.15em), `text-transform` (`none` or `uppercase`) and `font-variant-numeric` are
  the only type properties it allows; none can be animated or transitioned, and a pack cannot set a font size. Every
  animation a pack's CSS runs is mounted reading its names through `--wp-pack-motion`, a variable no pack
  may set: the page root sets it to `none` at the Effects levels Calm and Off, in lite mode and under reduced motion.
- **Variant colours** (`src/looks/look.ts`, `src/looks/pack-validate.ts`): a variant in look.json sets colours as data. A colour
  derived from the accent is a few bounded numbers the app turns into `#rrggbb` itself; no pack-supplied code or CSS runs, and
  the contrast check reads the result. A Look's T3 `label-color` reaches the labels only as `{accent}`, `{fg}`, `{muted}` (the
  card's own variables) or one colour that `safeFill` passes, held to 4.5:1 like any text colour. Its `series-1` to `series-6`,
  `meter-ok`, `meter-warn`, `meter-clip` and `icon-color` reach the card the same way, as fixed variables (`--w-s1`, `--w-meter-ok`,
  `--w-icon`): an alias of the card's own colours or of another T3 colour, or one colour `safeFill` passes; anything else is dropped.
- **Pack frames, ornaments and effects** (`src/looks/pack-validate.ts`, `src/looks/pack-frame.tsx`, `src/looks/effects.ts`):
  declarations in pack.json that the app draws with its own code; a pack supplies no markup or style for them. A frame's
  corners are at most 20 px and its stroke 2 px, in the Look's accent (at an `alpha` of 0.2 to 1); its spine is at most 6 px thick, its tab 64 by 8 px, its
  second line a fixed 2 px gap, all numbers in pack.json and drawn only where the card's padding keeps them off the content. Ornament text is at most 64 characters, passes the same
  injection scan as every pack.json string, and is drawn as a text node in a band of at most 10 px that takes no clicks. The
  render check treats these elements as app chrome. The animated kinds are overlays that never filter, move or clip a widget;
  the validator and the loader both refuse more than 3 flashes a second or more than two animated effects. `oklch()` colours
  are converted to sRGB, clamped to the gamut and written as the hex that the contrast checks read.
  The server signs a pack's stylesheet only: a pack with no `pack.css` carries no signature, since its pack.json and look.json
  are validated again every time it loads.
- **Component treatments** (`src/looks/treatments.ts`, `src/widgets/core/treatments.tsx`, `treatments.css`,
  `src/looks/stage-chrome.tsx`): a Look's `slab-*`, `readout-*`, `meter-*`, `share-style`, `avatar-shape`, `ring-style`,
  `graph-*`, `row-style` and `card-style` tokens are words from fixed lists, numbers in ranges and colours that `safeFill` passes, checked by the
  validator and dropped by the app when they are anything else; they switch on markup and CSS the app ships, never a pack's.
  The slab ink is held to 4.5:1 on every tone a slab can take, in every variant and on a scan line. A frame's `band`, `tint`,
  `grid`, `tone`, `rule`, `glow`, `caption` and outside `tab`, and a stage's `grid` and `chrome`, are numbers and words in ranges;
  a caption (64 characters) and the screen tab's text (32) must be printable with no markup and are drawn as an attribute's
  text and a text node at 11 px or more. Nothing here takes a URL or a click: the layer beside the card and the page chrome are
  `aria-hidden` and `pointer-events: none`, and the card's own box does not change. The card anatomy (`card-style: anatomy`,
  `src/widgets/core/card-anatomy.tsx`) prints the card's own title and, from the app's catalog, the widget's name, category and layout name.
- **Layout variants** (`src/widgets/layouts.ts`, `src/looks/pack-validate.ts`): a Look's `layouts` names, per widget kind and for
  the alerts and the island, one of the layouts the app's own code draws; the validator refuses any other kind or layout, a key
  is looked up only as the app's own (a prototype key is no kind), and the widget draws the layout from the data it already
  reads. No pack-supplied markup, style, code or URL is involved.
- **Pack motion** (`src/looks/motion.ts`, `motion-render.tsx`, `motion-runtime.ts`): a pack.json `motion` block names effects
  from a fixed list with numbers; the validator and the loader refuse an unknown effect or key and any value out of its range
  (one-shots at most 300 ms, a decode 900 ms, repeats at least 2 s apart). The app draws
  them with its own keyframes and one timer: no pack code, markup, style or URL. Text is never replaced: the noise is an
  aria-hidden copy over the real text, which stays in the page for assistive technology, privacy blur and export. The page
  runs at most one repeat a second; nothing runs while the page is hidden, at the Effects level Off, in lite mode or under
  reduced motion. The `value`, `list` and `boot` effects (`motion-value.ts`, `motion-list.ts`) work the same way: a count,
  a digit roll or a number's glitch is drawn in the aria-hidden copy while the real reading is in the page at once; a list's rows are found by
  an identity attribute the app's own widgets set and moved with `translate` and opacity only, never laid out again; the
  page starts at most three value runs and two change marks a second (so, with the one repeat, never over three flashes a
  second) and at most twelve runs at once. The copy a new row decodes in is an element the app adds and removes itself;
  it holds text only, written as `textContent`.
- **Animated pack SVG** (`src/looks/motion-svg.ts`, `svgIssue` and `svgStill` in `src/looks/pack-safety.ts`,
  `src/looks/motion-still.ts`): a pack SVG may carry a `<style>` and SMIL `<animate>` / `<animateTransform>`, read by the
  same fail-closed reader as every pack SVG and held to a grammar, not cleaned: a `<style>` holds only `@keyframes` and
  rules on one `.class` or `#id`, in a character set without quotes, slashes, backslashes, `&`, `<`, `>`, `!` or brackets
  (so no comment, escape, URL, at-rule other than `@keyframes`, or CDATA); a keyframe sets only `transform`, `opacity` or
  `stroke-dashoffset`; SMIL animates only `opacity`, `stroke-dashoffset` or `transform` of its parent, takes no `href`, and
  its times and values are clock values and numbers (no event `begin`, no `<set>`). A cycle lasts at least a second with
  at most seven steps, at most 24 elements of a file move, and a pack has at most one animated layer. `<text>`, scripts and every other element stay refused. An
  animated SVG may be drawn only as a stage layer that declares `animated` (the validator refuses one used from `pack.css`
  or on an undeclared layer); it is drawn like every pack image, as a CSS background, so nothing in it runs or reaches the
  page. The app shows the moving file only at the Effects level Full, out of lite mode and reduced motion; anywhere else it
  draws a still copy it makes itself: it reads the pack's own file from the address it is already served at, checks it
  again with `svgIssue`, cuts every `<style>` and SMIL element at the reader's tag bounds and draws the rest as a `data:`
  image. A file that cannot be read or checked draws nothing, never the moving one. A hidden page paints nothing.
- <a id="pack-scripts"></a>**Pack scripts** (`src/looks/pack-script/`): a pack may carry one effect script (`pack.json`
  `script`, one listed `.js` asset of at most 64 KB; the validator refuses any other `.js`). It is the only pack-supplied code
  the app runs, and it runs only in the pack-script sandbox: a dedicated module worker loaded from the app's own bundle (never
  a `blob:` worker, which would take the page's policy), hosting a QuickJS runtime (quickjs-emscripten, its release build as a
  separate `.wasm`). The guest's globals are the language's own, without `Date`, `Promise`, `Proxy` and `Math.random`, plus
  a frozen `fx` (`onFrame`, `draw`, `signals`, `rand`, `now`); no host function is installed in it, so it has no web API, no
  network, storage, `BroadcastChannel`, Tauri IPC, timer or navigation: a frame is one call into the guest and one JSON
  string back. The worker checks every command against an allow-list (rect, arc, path, a card's text box, boxes of its texts lit, underlined or wiped, batched points, gradients, a style of
  dash, cap, join, capped glow and a composite mode from the safe set source-over, lighter and screen, a clip to a card's box, a capped transform,
  reset; colours only as indices into the Look's palette, numbers clamped) and draws it on an `OffscreenCanvas` overlay that
  is `aria-hidden`, takes no pointer events and never filters, moves or clips a widget.
  - **Caps**: 2 ms of guest time a frame (an interrupt handler), 50 ms for the top level, 2,000 commands, 8,000 path points, 4,000 dots and a cost of 3,000 a
    frame (a glow's blur in px adds to the cost of each shape under it), an 8 MB heap and a 256 KB stack, 30 frames a second at Full and 15 at Calm, driven by the page's animation frames
    (the guest has no timer). A frame cut off by the interrupt at 2 ms is dropped (it draws nothing) and counts toward the fallback; three such frames in 10 s end the script
    and the pack's declarative effects stay (`fallback`); a memory or stack hit, an error, a top level past its time, or a
    frame the worker does not answer within 0.5 s (the interrupt is not polled inside the runtime's own native work, such as a large
    allocation near the heap limit) terminate the worker (`stopped`). The host samples each frame at 16 by 9 and
    shows at most three flashes a second (a change of 0.1 relative luminance in a cell is half a flash); a frame past that is
    not shown.
  - **Data**: per card its box, the lead bar's or ring's value as 0 to 1 rounded to hundredths, its threshold state, an event when
    it just arrived, moved or changed state (computed by the app from the last read, a direction and a state, never an exact value), and its
    texts as boxes with a glyph count, never a character; read at most 4 times a second. A card that blurs a value for privacy,
    and coding-agent and chat cards (`data-fx-quiet`), send nothing and are erased from the overlay after every frame.
  - **When it runs**: only while the server's switch is on (`GET /api/pack-scripts` `on: true`), the trust answer for the pack
    says so (`GET /api/packs/<id>/trust` `scriptRuns` with its `scriptSha256`), and the script comes by that hash from
    `GET /api/packs/<id>/fx.js?sha256=<hash>` as `text/javascript` (in a secure context the client checks the hash itself too);
    the client reads any other answer as "no script". The app bundles no pack script: the built-in packs were removed (they are
    theme packages now, in F3NN3X/infopanel-themes), so every script comes from a pack the user imported or a theme package, and
    is fetched and trusted as above.
    It starts only when the motion rules allow it (not at Effects Off, in lite mode, under reduced motion) on a visible page,
    and any change of these ends the worker. An unverified pack's script runs only after the user allowed it in the studio,
    asked once per pack; the kiosk never asks. Modified and revoked packs never run one.
- **App icons** (`POST /api/assets/app-icon`, `crates/sidegrid-server/src/app_icon.rs`): a rail item's icon read from a
  program's `.exe` and stored as a PNG asset. The studio names the program by its file name only (`Chat.exe`: letters,
  digits and a few punctuation marks, no separator, drive or `%`); the server looks for it among the programs running now,
  the App Paths Windows keeps for installed programs, and the PATH folders, and reads only a file on a local drive, so a
  name can never make it open a network share (no outbound SMB). Windows draws the icon (`PrivateExtractIconsW`), and the
  server keeps the pixels as a 96 px PNG; no code from the program runs. The route is answered for this machine only,
  whatever `ALLOW_REMOTE_UPLOAD` says, since it tells which programs are installed; it needs `X-Dashboard-Asset: 1` and
  JSON, and a cross-site request is refused before it (the request guard). A program's icon is read once per run, then
  answered from a cache. Off Windows the route answers 501.
- **Media keys and touch actions** (`POST /api/media/act`, `crates/sidegrid-server/src/media.rs`): a widget's or rail item's
  touch action may press play/pause, next or previous on the PC (`SendInput` of the three media keys; no other key can be
  named, and nothing is read back). Like the audio and OBS writes it needs `X-Dashboard-Control: 1` and JSON, a cross-site
  request is refused first, and another machine is refused unless `ALLOW_REMOTE_EDIT=1`. Touch actions run only routes
  that already exist with these guards (pages and the page lock through the control channel, audio, OBS scenes and mic,
  media keys), and the two below, each behind its own switch. Off Windows the route answers 503.
- **Running a command** (`POST /api/actions/run`, `crates/sidegrid-server/src/actions.rs`): a key or a touch action `{ "op": "run",
  "command": "…" }` asks the server to start a program on this PC. Every layer has to agree before anything starts, checked in
  this order:
  - the runner is off unless `ACTION_RUNNER=on` (the desktop app sets it from **Settings › Actions › Run commands from the
    panel**), read when the server starts. While it is off a run answers 403 `off`;
  - the request comes from this machine unless `ALLOW_REMOTE_EDIT=1`, and it carries `X-Dashboard-Control: 1` and JSON, so a
    cross-site page or another device can't post one (403 `remote`);
  - the command is approved word for word. Approvals live in `DATA_DIR/actions.json`, never in the config or a profile
    file, and only this machine can give or remove one (`PUT /api/actions`), whatever `ALLOW_REMOTE_EDIT` says. A config
    written from another device, or a screen imported from a file, can name a command but never approve it; the studio lists
    an import's commands for review, and **Settings › Actions** lists every command the screens name (403 `unapproved`);
  - the command is at most 2 048 bytes and cuts into a program (400);
  - test mode (**Settings › Actions › Test mode**, kept in `actions.json`) or `"dry": true` stops here: the server answers
    with the program and arguments it would start and starts nothing. The studio's **Test** button is a dry run.
  - **No shell.** The command is cut into a program and its arguments: spaces separate, double quotes group (`"C:\Program
    Files\App\app.exe" --flag`), `""` inside quotes is a literal quote, and nothing else is special: `&`, `|`, `>`, `^`, `;`
    and `%VAR%` are plain text. `std::process::Command` starts the program with each argument separate, quoting it for the
    Windows command line, with its input and output closed and the user's home folder as the working
    folder; the server doesn't wait for it. A `.bat` or `.cmd` program is run by Windows through `cmd.exe`: Rust's standard
    library escapes its arguments for that and refuses one it can't pass safely (CVE-2024-24576, fixed in Rust 1.77.2).
  - **Hold to confirm** is the kiosk's: a command marked so, and OBS's go live, run only after a 0.6 s hold on a card that
    shows the whole command (a hold on the key itself is that hold). The server can't see a finger and never relies on it.
  - **The log**: every run that reaches a decision, run, tested, refused or failed, is a line of
    `DATA_DIR/actions-log.jsonl` (time, the peer's address, the command, the outcome and why), cut back to its newer half
    past 256 KB. `GET /api/actions/log` reads the last 200, and `GET /api/actions` the switch, test mode and the approved
    commands; both answer this machine unless `ALLOW_REMOTE_EDIT=1`.
- **OBS go live** (`POST /api/obs/act` with `{ "op": "stream", "state": "start" | "stop" | "toggle" }`): starts or stops
  streaming in OBS. It answers 403 unless `OBS_STREAM_CONTROL=on` (**Settings › Actions › Go live and stop in OBS from the
  panel**), and otherwise has the guards of the other OBS writes. The kiosk always asks for a hold first. The Stream Deck
  plugin and its widget are unchanged and offer neither.
- **Agent approvals from the panel** (`crates/sidegrid-server/src/approvals.rs`, `hook_auth.rs` and `key_file.rs`, the hook in
  `crates/sidegrid-agent`, the prompt window in `src-tauri/src/agent_prompt.rs` and `src/agent-prompt/`): allowing a Claude Code
  or Codex tool call from the panel approves running code on this PC, so:
  - it is off unless the agent is named in `AGENT_APPROVALS` (`claude`, `codex`; the desktop app sets it from
    **Settings › Coding agents › Answer … from the panel**, one switch per agent), read at start only. While an agent is off
    its requests are only recorded as the "waiting" state the kiosks already show, and answered at once with no decision;
  - the `PermissionRequest` hook (`sidegrid-agent permission <agent>`, the only hook that runs in the foreground, with a 30 s
    timeout and `onFailure: continue`) posts the request from this machine with the agent header and a fresh nonce
    (`POST /api/agents/permission`, loopback-only like every agent post) and waits up to 25 s. It prints a decision only for
    an explicit allow or deny that carries the server's signature (below), in the documented
    `hookSpecificOutput.decision.behavior` shape (deny with a message, never `interrupt`). No answer, a refusal, an error, an
    unsigned or wrongly signed answer, or a server that isn't running prints nothing, and the agent shows its own prompt in
    the terminal: silence never allows and never denies. The agent's own deny and ask rules still apply to an allow;
  - a request is read and answered only in Sidegrid's own prompt window on this PC, by IPC, never over HTTP:
    `GET /api/agents/requests`, `GET /api/agents/requests/log` and `POST /api/agents/answer` answer 403 to everyone,
    loopback included. The window is one of the app's local pages (`app/agent-prompt.html`), which never navigates to the
    server's pages; `agent_requests` and `agent_answer` are granted to that window alone (`capabilities/agent-prompt.json`)
    and check its label too. The studio and kiosk window, which runs the server's pages and any code widget, can only tell
    the app its page area (`agent_prompt_room`), so the window sits over the panel. A kiosk in a browser can't answer: the
    prompt still opens on the PC running the app, else the agent asks in its terminal. A server run without the desktop app
    has no prompt at all. There is no pairing of other devices;
  - the window shows every field of the tool's input, the command or file first, an edit as a diff and a file's new content
    in full, newlines and runs of spaces kept and lines never wrapped or cut, in a box that scrolls. An answer names the
    request it was given for, and the server takes it only while exactly that request waits: a hold in progress is dropped
    when another request takes the screen. Deny is a tap and Allow is a 0.6 s hold; nothing answers by itself. The Coding
    Agents cards never answer: they say to answer in the prompt or the terminal;
  - an answer is signed for the hook: keyed BLAKE2b-256 (as `pack_sign.rs` uses) over the hook's nonce, the request's id and
    the decision, with a 32-byte key the server makes on first use. The key lives in this user's own folder, never the data
    folder: `SIDEGRID_CONFIG_DIR` when set (test runs), else `%LOCALAPPDATA%\dev.f3nn3x.infopanel-studio` on Windows
    and `$XDG_CONFIG_HOME/infopanel-studio` (or `~/.config/infopanel-studio`) elsewhere. It is created owner-only (mode 0600;
    on Windows a protected DACL for this user and SYSTEM, nothing inherited, owned by this user), and both the server and the
    hook check that on every read: a key owned by someone else or open to another user or group is refused. The server then
    makes a fresh one; the hook takes no answer;
  - every outcome is logged to `DATA_DIR/agent-approvals-log.jsonl` (time, who answered, the agent, project, tool, the
    request in full, and allow, deny, `none` for a wait that ran out or `gone` for a hook that went away), cut back to its
    newer half past 256 KB. **Settings › Coding agents** reads the last 200 by IPC (`agent_answers_log`).

- **Profile files with images**: an exported screen carries the images it names as base64, within the import's 5 MB. On
  import each goes through the upload route above (magic bytes checked, an SVG sanitised) before the screen points at it;
  an entry whose id, type or data does not have the expected shape is dropped unread.
- **Path safety**: static and asset paths reject `..` and dot segments with prefix checks.

### Agent approvals: threat model

What answers a request has to be Sidegrid's prompt window, driven by a person at this PC.

- **It protects against** the agent asking, or any other program on this PC, approving a request over HTTP (it can reach
  loopback, and could copy any static header); pages and code widgets on the server's origin, which share the studio and
  kiosk window but get none of the prompt's commands; other devices on the network, which can't post a request, read one
  or answer one; a program that takes the server's port before it starts, or answers in its place, which can't sign an
  answer, so the hook ignores it; another user of this PC planting or reading the key (it is owner-only and checked); and an
  answer meant for one request landing on another (each answer names its request and is taken only while that one waits).
- **It does not protect against** a program already running as this user. Such a program can read the key and sign its
  own answers, drive the prompt window's input, or simply edit the agent's settings and hooks; nothing in a user's session
  can tell it apart from the user. Keep the switches off for an agent you don't watch.

## Device batteries

The **Device Batteries** source (1.4.0-beta, Connections › Peripherals) reads the battery level
of your wireless devices on this PC — mice, keyboards, headsets, controllers, phones. Its rules:

- **Opt-in and local.** The master switch is off; turning it on (Connections › Peripherals) is a
  local setting. `DEVICE_BATTERIES=off` (or `0`) is a hard override that forces the source off
  regardless of the switch.
- **Read-only device I/O.** The poll core (the ported batterymon-proto drivers, in
  `crates/sidegrid-battery`) opens HID collections and sends only the vendors' documented read-only
  battery queries; unknown devices are never written to. It needs no admin rights and installs no
  driver. A device that misbehaves can be hidden per device in Settings: it is then still opened
  by the poll but contributes no readings (a "never open at all" block-list is not exposed; the
  prototype's `IgnoreDevices` registry value had that role and is not carried over).
- **One optional external program.** The HeadsetControl fallback runs `headsetcontrol.exe -b -o
  json` on a background thread **only when that exe is found next to the server or on `PATH`**;
  nothing else leaves the process (AirPods and Galaxy Buds are read through WinRT/Winsock on this
  PC, Phone Link through the file Windows already writes).
- **What is stored.** Device renames and hidden devices live in `integrations.json`
  (`peripherals`, no secrets). The readings themselves are in memory only, streamed to kiosks
  like any other sensor reading — they leave the PC only as far as your own kiosks do.
- **Routes and guards.** `GET /api/devices/battery` and `GET /events/devices` are reads, served
  like any sensor data. Writing the settings goes through the existing integrations guard
  (`X-Dashboard-Config: 1`, JSON, size caps, refused from other machines unless remote editing is
  on). The poll never runs in a request path; the stream reads a watch channel.

## Widget publisher keys

Code widgets (`ext:<publisher>.<id>`) are taken only with a publisher signature: minisign (Ed25519, pre-hashed) over a
canonical form of the package's manifest, which lists every file's SHA-256 (`crates/sidegrid-server/src/widget_sign.rs`). The
server checks it on import and on every read; a package that does not verify is not stored, or not served. This is not the
pack signature (`pack_sign.rs`), a local check only the server can make.

- **Trusted keys** (`crates/sidegrid-server/src/widget_keys.rs`): the owner's key, built into the app; Themely's, a slot that
  stays off until Themely signs packages; and keys the user adds in the desktop app's **Settings › Widget publishers**. A
  user key is added only there, through the app's own commands (the Settings window's capability, the same gate as every
  Settings write); never from an import or install prompt, and never over HTTP (`/api/widget-keys` is read-only).
- **Publishers**: a key signs code widgets only for its publisher names. The owner's key holds `infopanel` and
  `infopanel-studio`, Themely's `themely`; a user key holds the names given when it is added, none reserved and none
  another key holds. An import never replaces a signed package unless the same key signed it.
- **Revoke list** (`crates/sidegrid-server/src/widget-keys-revoked.json`): ships with app updates only, never fetched. A key on it
  (matched by its key bytes as well as its id) refuses everything it signed.
- **Off switch**: `USER_CODE_WIDGETS=off` hides and refuses every code widget that is not built in (`USER_WIDGETS=off`
  every user widget). The Widgets page's "Third-party code widgets" and "Turn this widget off" are the server's too
  (`DATA_DIR/widgets/.code.json`, `PUT /api/widgets/code` under the import's guards), so every page that asks this server obeys
  them, kiosks on other devices included. While that file can't be read, the switches' route and every code widget's files answer
  503 (`store_unreadable`) and nothing is written over it. A file that can be read but is damaged turns every code widget off
  (`"damaged": true` in the switches) until the user sets a switch: the server then keeps it as `.code.json.damaged-<uuid>` and
  starts with every stored code widget in `off`.
- **Loading** (`src/widgets/code/loader.ts`): the studio and the kiosk import `widget.js` same-origin, and only when the list
  says it verifies with a trusted key and is not off. The import asks for the bundle by the SHA-256 its verified manifest lists,
  and the server serves it only while it is those bytes and still verifies, so a file changed on disk never runs under a URL the
  page already holds. A widget on screen is asked again every 30 s and drops its code when it no longer verifies. It then runs
  in the page with the same access as a built-in widget (owner decision): sensors, screens, settings and the network. What the
  bundle returns is checked before it is registered, and a widget that throws while it draws is contained in its zone. How to
  write and sign one: [code-widgets.md](code-widgets.md).

### The owner's key (one-time owner step)

The owner key is its own minisign key, never the updater's: a leak of one must not compromise the other. It is set: the
public key is built into the app and its secret half lives only on the owner's machine. A build with the slot left empty
shows "Not set up" and trusts nothing. To make a new one (to replace it), on the owner's machine, outside the repo:

```
minisign -G -p infopanel-widgets.pub -s infopanel-widgets.key
```

Keep `infopanel-widgets.key` and its password offline (never in the repo, CI or an agent session). Put the second line of
`infopanel-widgets.pub` into `OWNER_KEY` in `crates/sidegrid-server/src/widget_keys.rs` (`Some("RW...")`), and sign a package
with `node tools/widgets/sign.mjs <package-folder> --key infopanel-widgets.key --password-env MINISIGN_PASSWORD`.

## Pack signatures

A theme pack may carry its publisher's signature and Themely's countersignature
(`crates/sidegrid-server/src/pack_trust.rs`). They say who made a pack's files and whether someone reviewed exactly those files;
they never make a pack safe. A pack's script is contained by the pack-script sandbox, whatever its signature says. This is
not the local `pack.sig` (`pack_sign.rs`), which only marks that the studio's render check passed on this machine and is
never shown as verified.

- **What is signed.** The server makes the pack's manifest itself, from the files it holds, on every read: each file's path,
  size and SHA-256, every file but the two signature files and `pack.sig`, as canonical JSON after a domain of its own
  (`tests/fixtures/packs/canonical-vector.json` pins it for the server and `tools/packs/sign.mjs`). The publisher signs it
  with minisign (`pack.minisig`), the code widgets' scheme. Themely countersigns a statement
  `{ manifestSha256, packId, version, publisherKeyId, checksVersion, reviewLevel, sourceHash, issuedAt }` (`themely.json`).
- **Keys.** Themely's countersignature is checked with Themely's signing keys as its root-signed key list names them (see
  [Themely marketplace](#themely-marketplace)), never the code widgets' Themely key or the updater's key; the revoke list
  (`revoked.json`) is checked with the same keys. A debug build takes a test key from `PACK_THEMELY_TEST_KEY`; a release build
  never reads it. Other publishers are the keys the user added in Settings ›
  Widget publishers (never from an import prompt), each with an "Allow pack scripts" switch that is off when the key is added.
- **States and badges.** Built-in (the app's own); **Verified by Themely** (Themely's countersignature with
  `reviewLevel: "reviewed"` and the publisher's signature, both over these bytes: "Themely ran its automated checks and a
  person reviewed these exact files"); **Signed by <publisher>, not reviewed** (a key the user added); amber **Unverified**
  (no signature, or one from a key this app does not know); red **Changed since it was signed** (a signature this app can
  check no longer matches the files: refused); red **Withdrawn: <reason>** (on a revoke list: refused, its files kept).
  A refused pack is still listed, with the reason, so the studio can say why; its files answer 403 and it is not worn.
- **Updates.** An import that replaces a signed pack needs the same publisher key, a reviewed pack a reviewed update, and a
  higher version (the same version only with the same files). The server remembers the last signed version of each id
  (`packs/.installed.json`) after the pack is removed, so an older signed version cannot come back. A signed pack stored is
  never replaced by an unsigned one.
- **Staged import.** An import never writes over the stored pack until the new copy has passed. Studio stages it
  (`POST /api/packs/<id>/stage`, answering an `op`) into `packs/.import-<op>`, has the server sign its style sheet there
  (`sign` with the `op`), reads it back from there (`GET /api/packs/<id>/<file>?op=<op>`, served only with its own `op`) and
  only then commits (`POST .../commit`), which checks the staged folder again (contents, trust, update rules) and swaps it
  in, putting the previous pack back if the swap fails. Any failure aborts that `op` only (`POST .../abort`), so one import's
  cleanup cannot remove another's, and a first import that fails leaves no entry. The commit writes the version record
  (`.installed.json`) with the swap: a record that cannot be written takes the new pack out again, and a pack that cannot
  be put back is an error (it returns at the next start). With no answer or a server error from the commit, Studio reads
  the stored pack again and says which version is stored. A swap a crash interrupts is undone at startup (the last
  committed pack wins) and staged folders are swept. At most 4 imports are staged at once (429 beyond), their bytes count
  toward the packs' total, and one left unfinished for an hour is removed by the next stage or at startup. A server
  without these routes answers 405, and Studio then stores nothing.
- **Revocation.** The update-shipped list (`widget-keys-revoked.json`) now also holds withdrawn packs, by id (and version)
  for a signed pack or by manifest hash for any; a key on it refuses the packs it signed. Themely's `revoked.json` adds to it:
  signed by one of Themely's signing keys, with a `version` that only rises (an older list is refused as a rollback) and an
  `expires` date (an expired list is refused, so a frozen copy cannot be replayed). The server fetches it once a day through
  the guarded, host-pinned client (as the weather source), sending only the request (`crates/sidegrid-server/src/pack_revocation.rs`).
  `PACK_REVOCATION=off` turns the fetch off. While the fetch is on and no list has been confirmed for 30 days, every pack's script
  stops; their declarative parts are not affected.
- **Scripts.** `GET /api/packs/<id>/trust` says whether a pack's script runs (`scriptRuns`): it has one, `PACK_SCRIPTS` is not
  off, the studio's switch (`/api/pack-scripts`, stored server-side) is on, the pack is neither changed nor withdrawn, the
  revoke list is not stale, and it is verified, signed by a key whose "Allow pack scripts" is on, or the user said yes to
  these files (`PUT /api/packs/<id>/script-consent`, under the import's guards, bound to the manifest's hash so an update
  asks again). `GET /api/packs/<id>/fx.js` serves the script only then, by hash, as `text/javascript` with `nosniff`,
  `no-store` and a CSP that allows nothing; the file route never serves a pack's `.js`. Every kiosk asks, so the switches
  hold on every device.

## Themely marketplace

Widget and theme packages from Themely (`crates/sidegrid-server/src/marketplace.rs`, [plugin-packages.md](plugin-packages.md#phase-7-the-marketplace-in-the-app)).

- **Network:** only themely.dev, through the guarded client: no redirects (a 3xx is an error), no proxy, private addresses
  blocked, every body capped, 30 s per request. A debug build can point at a test registry (`SIDEGRID_REGISTRY`, `SIDEGRID_REGISTRY_KEY`),
  kept in its own record and sign-in file; a release build ignores both.
- **Themely's keys:** the app pins only Themely's root key (`CE574864C4FFE2D0`, `themely_keys.rs` `ROOT_KEYS`). The root signs
  nothing but the list of Themely's signing keys (`/api/v1/keys.json`), and the signing keys sign the catalog, the revoke list and
  each package's `themely.json`. The list is fetched at start, every six hours and once when a signature names a key the app
  doesn't know, through the same guarded client. It is accepted only when the pinned root's signature holds over its exact bytes,
  its `root` is that root, its `sequence` is at least the highest accepted and its shape is exactly format 1; the accepted list is
  kept in the data folder and checked again at every start (a copy that fails is ignored). Trusted signing keys are the list's
  keys minus every key it revokes. A stolen or replaced signing key is handled by Themely publishing a new list, with no app
  release; a stolen root needs one. Until a list has been accepted once, the key Themely signed with before the list existed
  (`ACE656E8D1ADA8FA`) stands in, never once a list revokes it.
- **What is trusted:** the catalog only with a signature from one of those signing keys, a sequence no lower than the highest
  seen (no replay) and an unexpired date; a download only when its SHA-256 is the catalog's, its grants are the listed ones and
  Themely's countersignature holds for its files. A statement signed only by a key the list has revoked no longer counts as
  Themely's (the package reads as unreviewed) until Themely signs it again.
- **What isn't:** the listing details (description, price, rating, downloads, links) are Themely's unsigned display data. They are
  shown as text, links are kept only on Themely's host, and they only order the list.
- **Permissions:** the studio lists a package's grants before it installs, and an update that adds a grant waits for the user;
  automatic updates install only those that add none.
- **The sign-in:** the device flow's `download` token is written owner-only (mode 600, or a protected DACL on Windows) to
  `themely-signin.json` in the user's own folder, never the data folder, and read back only while it still is. It goes only with
  package downloads, never to the page (the account route says only signed in or not). Sign out deletes it; the user can also
  revoke it on Themely.
- **Connections and API keys** (`connections.rs`, `vault.rs`): a package widget's credential is sealed with DPAPI for this Windows
  account (an owner-only file elsewhere), never returned by any route, and added by the server only to requests to that
  connection's own origin. The widget's script gets the JSON answers, with an echoed credential blanked; it sends only the
  manifest's `actions`, with placeholder values of plain characters. Pictures come only from the manifest's `images` patterns
  (a route on the connection, or an `https://` URL on a connector host, fetched without a credential and on public addresses
  only), for a package with the `images` permission, as PNG, JPEG, WebP or GIF (never SVG), with a sandbox CSP. A sign-in
  connection's session (a cookie or token) is kept in memory only, blanked from answers like the key, and dropped when the
  connection is saved or deleted; a refused sign-in waits 15 s before the next, so a wrong password can't lock the account. No
  redirects, a 15 s timeout, an 8 MiB cap. A connection trusts the CA certificate the user saved for it, and only that one, for
  `https`; accepting a server's own certificate unchecked is per connection and off by default. Saving, testing and actions need
  the write guard (this computer); reading the routes is open to the LAN's kiosks, as the package's files are.
- **Another app's sign-in file** (the `file` auth): the manifest names one file under the user's home (`~/…`, no `.` or `..`
  parts, no link, at most 64 KiB) and one `https` origin, both in the grant (`connection:file:<path>@<origin>`) the install sheet
  shows. The server reads the file at each request and sends the headers it fills from it to that origin only; the script never
  sees the file or the headers, and the token is blanked from answers.
- **Streams and media** (`stream`, `media` permissions): the server relays only the manifest's `streams` and the files its
  `media` patterns allow, on the placement's connection (or a `media` URL on a connector host, without a credential), as video,
  audio, JPEG or MJPEG, never a document, with `nosniff` and a sandbox CSP; at most 8 relays at once. The page never gets the
  credential. Each stream's route and each media pattern is a grant (`stream:<path>`, `media:<pattern>`), so an update that
  adds or changes one asks first.
- **Connectors** (`connector.rs`, `connector_prelude.js`): a package's server-side script runs in QuickJS with no files,
  processes, environment or modules. The prelude gives it `fetch`, `WebSocket`, timers, `console` and `connector` over one host
  call, which it then removes from the script's reach. One long-lived instance runs per package and set of connections, on its
  own thread, with a 32 MiB memory limit, a 512 KiB stack and an interrupt after 2 s on every call into it; at most 8 fetches in
  flight, 8 sockets, 64 timers (an interval at least 100 ms), 1 MiB per emit and per request body, and its storage capped at the
  manifest's `storage` (at most 1 MiB). It stops two minutes after the last read, and one that stopped starts again no sooner than
  30 s after it last started, so a script that throws at once can't spin. A fetch or socket on the connection is signed by the
  server (the script never holds the key; an echoed key is blanked from bodies, headers and socket frames) and may not set
  credential or transport headers; a fetch elsewhere goes only to the manifest's `hosts` (grants the install sheet shows), on
  public addresses, without redirects. A socket elsewhere goes only to those hosts too, after the same public-address check
  (its name is resolved once for the check and again by the socket's own connect). Its console lines (the last 50) are served to the widget's Console.
- **Package views** (`src/widgets/scripted/`): the view's tree is checked by `schema.ts` and drawn by the app. Its markup is
  rebuilt from an allow-list (`sanitize.ts`): a `style` attribute keeps only listed layout, box, type and colour properties and
  `--custom` ones, never `url()`, `expression()`, `image-set()`, `element()`, `javascript:`, `@`, `\`, a comment or
  `!important`, and `position` only `static`, `relative` or `absolute`, so nothing loads and nothing leaves the box; `<img src>`
  is a package file or a `source:` picture through the image route. `widget.css` (`css-scope.ts`) is scoped to the widget's box;
  its one `url()` is a `@font-face` `src` naming a font file under the package's `assets/`, and font and keyframe names are
  prefixed per widget, so a package can't replace a theme's font.
- **Install from a file:** `POST /api/packages?check=1` runs the package checks and the trust evaluation an install starts with and
  answers with the package's grants, trust and what is installed now, writing nothing, so the install sheet shows what a file may do
  before it is stored. The install itself can still refuse what only it checks: a package of another signer or of the same version
  with other files replacing an installed one, a folder loaded unpacked under the same id, a changed package during an automatic
  update, and the count and size limits.
- **Removing** a package states the copy the user saw (its origin and manifest hash), checked under the store's write lock: a page open
  since before another window's change gets a 409 and removes nothing.
- <a id="recovering-a-store"></a>**Recovering a store** (`set_aside.rs`, the same for packages, packs and stored widgets). An install
  sets the old copy aside until the new one is in place. What a crash leaves is settled when the app starts, and nothing is deleted
  while anything is uncertain:
  - A folder that can't be read whole changes nothing. A store that is switched off isn't touched.
  - A copy whose files can't be read is unknown, not damaged or gone: it stays, nothing takes its place, and nobody else's package
    waits for it. A package can't be replaced meanwhile, since its signer can't be compared.
  - Nothing comes back while the record of pulled versions (`marketplace.json`) or the list of withdrawn packs exists and can't be read.
    Neither file is written over then; a damaged marketplace record is replaced only when the user asks, and kept beside the new one.
    The new one starts from Themely's current catalog, no older than the catalog in memory or the sequence the damaged one still names.
    Meanwhile the versions the catalog in memory pulls are turned off and, until a current one is in memory, those that can still be
    read in a damaged record.
  - Every version Themely's catalog pulls is recorded, not only those of packages the record has as installed, so a pull also reaches a
    package the app no longer knows is from Themely.
  - A copy comes back only when the store's own check passes it (its id, its files, its signature) and it needs no new answer from
    the user: a package signed by Themely or a publisher the user added; a pack signed the same way and no older than the version
    recorded, or an unsigned one with no script; a recipe, whoever signed it, unless its signature is by a key the app doesn't know or
    its files changed; a code widget by a known key. Anything unsigned that runs code waits for the user, and so does a version
    that was pulled or a pack that was withdrawn.
  - Of several, the newest comes back, and only when no other could have been the one in use: two with the same time, or one whose time
    can't be trusted, all wait unless their files are the same.
  - A damaged copy in use is replaced only by such a copy, and is kept beside it (`.damaged-…`) until the package is installed again or
    removed. Older copies are deleted only under a copy in use that passes its checks.
  - An uninstall renames every copy to `.import-gone-<id>~…`, the one in use last, before it deletes any. A start finishes it only when
    nothing else of the package is left; otherwise it was cut short or refused, so every copy is kept and waits for the user.
  - A package another publisher signed can't be installed over a signed copy that waits, as it can't over one in use.
  - The user can put a waiting package back (`POST /api/packages/<id>/restore`): the install's guard and refusals, for the exact copy that was
    shown, checked again under the write lock. Here unsigned code may come back, after a sheet that says nobody signed it and
    what it can do.
  - The copy is checked again once it's in its place; if it isn't what was chosen, everything goes back.
- **Writes:** install, updates, settings and the sign-in need `X-Dashboard-Package: 1` and come from this computer (unless
  `ALLOW_REMOTE_UPLOAD=1`); loading an unpacked folder is from this computer only, whatever that says.
- **Theme packages:** checked with the pack rules (CSS scope, contrast, font licences, SVG safety) on every read, as an imported
  pack is, and worn under their package id, so none can take the place of the app's own Classic look or a skin. Their effect scripts run in the pack-script
  sandbox, and only for a package Themely reviewed or checked, or the user's own folder, while pack scripts are on.
- **A developer's folder:** loaded in place and checked by `sidegrid-package` on every read; an unsigned folder runs (it is the
  user's own), a signed one whose files changed doesn't. The folder picker is a Tauri command granted to the studio window only.

## Review findings (2026-10-22) and what happened

| Severity | Finding | Outcome |
|---|---|---|
| Medium | Opener plugin link handler denied by ACL (links did nothing) | Fixed: handler off, `on_new_window` opens links |
| Medium | No CSP / framing / nosniff headers on server HTML, where the Studio has IPC | Fixed: `security_headers.rs` |
| Medium | Config, settings and integrations writable from any LAN device | Fixed: opt-in "Allow editing from other devices", off by default (decision) |
| Medium | Image proxy could reach LAN, loopback and metadata addresses (SSRF) | Fixed: guarded lookup with `blockLan` |
| Low | Integrations PUT from LAN could repoint OBS host/password | Fixed by the remote-edit opt-in |
| Low | `open_devtools` ungated in release | Fixed: debug mode only |
| Low | Runtime capabilities for an old origin are never removed after a port change | Deferred: Tauri 2.12 has no remove API; the nav guard stops windows loading the old origin (comment at `add_studio_capability`) |
| Low | The app adopts any process answering `/api/health` (same-user only) | Accepted: same-user malware is already equivalent. Option: a per-launch nonce |
| Low | Updater signing key has no passphrase | Decided: skip. The passphrase would sit in GitHub secrets next to the key. Rotating the key would break updates for installed copies; adding a passphrase means re-encrypting the same key locally (`minisign -C`-style) and updating both secrets |
| Info | `withGlobalTauri: true` exposes `window.__TAURI__` on server-origin pages (the ACL still gates commands) | Open: set false if nothing uses it |
| Info | `freezePrototype` unset | Open: try it, it may break libraries |
| Info | Installer not Authenticode-signed (updates are minisign-signed) | Open: sign when a certificate is available |
| Info | OBS password and calendar links stored in plaintext in `integrations.json` | Accepted, documented |
| Info | Loopback checks use the socket address; a same-host reverse proxy would make every client look local | Documented: don't put a reverse proxy in front without `ALLOWED_HOSTS` and auth |
| Info | `msSmartScreenProtection` is disabled by wry's default args (affects Web Page frames) | Open: would need the same args for every webview |

## Not verified

- The desktop app's IPC under the new server CSP, and a Web Page widget under it (both reasoned from the policy).
- A real write from another LAN device (unit tests cover `remoteEditRefusal`; route tests bind 127.0.0.1).
- The proxy's connect-time pinning against a real public host.
- The pack revoke list fetch against themely.dev: a release build fetches `/api/v1/revoked.json` at start and daily
  (`pack_revocation.rs`; `PACK_REVOCATION=off` stops it), but the tests run it only against signed lists, never over the
  network. (docs/themely-contract.md is a dated mirror: its "Changes needed" list predates the key-list following, the
  revoke-list fetch and the skipping of unknown listing kinds that this app now does.)
- Pack scripts: that Tauri IPC is refused from the pack-script worker in WebView2 (the guest has no host function at all, so
  this is the worker's own reach), and that every kiosk browser gives a URL worker its own response's policy rather than the
  page's. The worker's script is served with a policy of its own (`default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'`, `nosniff`) and the runtime's `.wasm` as `application/wasm`; that a browser applies that policy to the worker is tested in Chromium only.
