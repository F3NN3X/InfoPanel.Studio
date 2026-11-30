# Writing widgets for InfoPanel Studio

Widget packages are how anyone adds a widget to InfoPanel Studio: a folder with a `widget.json`, installed from a file, from
Themely's Marketplace, or tested straight from your disk. This is the walkthrough; the reference is
[docs/package-format.md](../docs/package-format.md), the SDK is `example/infopanel.d.ts`, and publishing is
[docs/publishing-packages.md](../docs/publishing-packages.md).

## Your first widget in ten minutes

1. **Get the example.** In the studio, **Marketplace › Developer › Start from an example › Widget › Download**, and unpack it (or
   copy `widgets/example` from this repository).
2. **Name it.** In `widget.json`, set `id` to `plugin.<you>.<name>` (lowercase letters, digits and `-`), and its `title`.
3. **Load it.** **Marketplace › Developer › Choose folder…** and pick the folder. Problems show under it; fix them and they go.
4. **Place it.** **Add to screen**, or find it in the Add panel with the other widgets.
5. **Change it.** Edit `widget.js` and save: the widget on screen follows within a few seconds. `console.log` lines are on the
   widget's **Data** tab, under **Console**, with how long each step takes.

```js
/// <reference path="./infopanel.d.ts" />
widget.define({
  init: function (settings) { return { temp: null }; },
  update: function (state, data) { return { temp: Number(data["libre.gpu.0.temp"]) }; },
  view: function (state) { return h("metric", { value: state.temp ?? "–", unit: "°C", label: "GPU" }); }
});
```

`reads` in `widget.json` lists the sensor key prefixes the widget may see (`"libre.gpu."`); nothing else reaches it.

## Choosing a tier

| You want | Use | Code |
| --- | --- | --- |
| A layout of Studio's own blocks (values, rings, bars, charts) | a **recipe**: build it on the Widgets page, export it, set `view.recipe` | none |
| Your own drawing, logic, controls or markup | a **script**: `view.script` (`widget.js`) | JavaScript in a sandbox |
| Data from a server of yours (Proxmox, a NAS, a media server) | **sources** with `data` routes and `actions` | none for the requests |
| Several calls, paging, or shaping an answer before it's drawn | a **connector** (`connector.entry`), beside a script | JavaScript in the app's server |

A script runs in a QuickJS sandbox with no DOM, network or storage of its own. It returns a tree of nodes (`text`, `box`, `grid`,
`metric`, `ring`, `bar`, `spark`, `stat`, `icon`, `image`, `html`, `canvas`, `button`, `toggle`, `slider`, `select`, `input`) that
the app checks and draws with its own components, so every theme applies to it. `widget.css` styles it, scoped to its box.

## Reading your own server

Declare the connection in `sources`, the routes in `data` and the commands in `actions`; the user enters the address and the
key in the widget's **Connection** section, and the app's server makes every request. Your script never sees the key.

| The server wants | `sources.auth` |
| --- | --- |
| Nothing | `"none"` |
| `Authorization: Bearer <key>` | `"bearer"` |
| A username and password, as HTTP basic auth | `"basic"` |
| A header, maybe shaped (`X-Api-Key: …`, Proxmox's `PVEAPIToken=…`) | `{ "header": "Authorization", "format": "PVEAPIToken={user}={key}" }` |
| A query parameter | `{ "query": "apikey" }` |
| A sign-in that answers a cookie or a token | `{ "login": { "path", "body": "json", "fields": { "username": "{user}", "password": "{key}" }, "session": "cookie" } }` |

Your script reads `ctx.sources.<route>.json` in `update`, and sends `widget.act("<action>", { name: value })` from a handler. A
widget can show several servers with `sources.max` (up to 4): `ctx.connections` has each one. `widgets/proxmox-nodes` is a
complete example; `setup` gives the Connection form your own steps and labels, and `test` the route **Save and test** asks.

Pictures from the server (posters, covers) are `image` nodes with `src: "source:<path>"`, on the routes `images` declares (with
the `images` permission).

## Designing for panels

- **Sizes.** `size.default` and `size.min` are in grid cells. A 1×1 cell is small on a 7" panel: test the smallest size your
  `min` allows. `ctx.size` (`xs`, `sm`, `md`, `lg`) and `ctx.w`/`ctx.h` say how much room there is; a view may return
  `{ title, compact, body }`, and the shell shows `compact` (a label and a value) when the box is too small for `body`.
- **Glanceable.** One big number reads from across a room; three small ones don't. Use `tone: "warn" | "crit"` for state rather
  than your own colors, so themes and accessibility settings apply.
- **Calm.** A tick (`every`, at least 33 ms) costs CPU on a kiosk that runs all day; update on new readings instead when you can.
  The Console shows your step time against the 50 ms budget.
- **Settings.** Everything a user might change is a `settings` entry (`text`, `number`, `toggle`, `choice`, `multi`, `color`,
  `sensor`): the inspector shows them under Options, and your script gets them as `ctx.settings`.

## Packaging and publishing

```
node tools/packages/sign.mjs <folder> --key <you>.key       # your publisher signature: package.minisig
ips-package check <folder> --json                            # what Themely will see
ips-package pack <folder> --out <you>-<name>-<version>.zip   # the file to submit
```

Then submit the ZIP on Themely (Author settings › Packages) or with `POST /api/v1/submissions`. An update raises `version`; one
that asks for a permission the last version didn't waits for each user's approval, so ask only for what you need. The full steps,
from a publisher key to review, are in [docs/publishing-packages.md](../docs/publishing-packages.md).
