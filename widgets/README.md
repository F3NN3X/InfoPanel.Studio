# Writing widgets for InfoPanel Studio

For the whole path (built-in or package, layout, colour rules, the checks and the theme audit) see
[docs/creating-a-widget.md](../docs/creating-a-widget.md).

Widget packages are how anyone adds a widget to InfoPanel Studio: a folder with a `widget.json`, installed from a file, from
Themely's Marketplace, or tested straight from your disk. This is the walkthrough; the reference is
[docs/package-format.md](../docs/package-format.md), the SDK is `example/infopanel.d.ts` (a connector's is
`example/connector.d.ts`), and publishing is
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
| Several calls, paging, a live socket, or shaping an answer before it's drawn | a **connector** (`connector.entry`), beside a script | JavaScript in the app's server |

A script runs in a QuickJS sandbox with no DOM, network or storage of its own. It returns a tree of nodes (`text`, `box`, `grid`,
`metric`, `ring`, `bar`, `spark`, `stat`, `icon`, `image`, `video`, `html`, `canvas`, `button`, `toggle`, `slider`, `select`,
`input`) that the app checks and draws with its own components, so every theme applies to it. `widget.css` styles it, scoped to
its box: it may use `@container` queries (the box is a size container), `@keyframes`, and `@font-face` with a font from the
package (`url("assets/x.woff2")`). Markup may carry a `style` attribute of layout and colour properties; anything that loads
is dropped. Every colour reads the card's token contract (`var(--w-fg)`, `var(--w-muted)`, `var(--w-card)`, `var(--w-accent)`, … :
[docs/theming.md](../docs/theming.md)): the app paints the card, light under a light pack and dark under a dark one, and your view
draws on it in its ink.

## Reading your own server

Declare the connection in `sources`, the routes in `data` and the commands in `actions`; the user enters the address and the
key in the widget's **Connection** section, and the app's server makes every request. Your script never sees the key.

| The server wants | `sources.auth` |
| --- | --- |
| Nothing | `"none"` |
| `Authorization: Bearer <key>` | `"bearer"` |
| A username and password, as HTTP basic auth | `"basic"` |
| A header, maybe shaped (`X-Api-Key: …`, Proxmox's `PVEAPIToken=…`) | `{ "header": "Authorization", "format": "PVEAPIToken={user}={key}" }` |
| A key pair in two headers (Alpaca) | `{ "headers": { "APCA-API-KEY-ID": "{user}", "APCA-API-SECRET-KEY": "{key}" } }` |
| A query parameter | `{ "query": "apikey" }` |
| A sign-in that answers a cookie or a token | `{ "login": { "path", "body": "json", "fields": { "username": "{user}", "password": "{key}" }, "session": "cookie" } }` |
| The token another app keeps in a file under your home | `{ "file": { "path": "~/.app/credentials.json", "origin": "https://api.example.com", "headers": { "Authorization": "Bearer {/token}" } } }` |

Your script reads `ctx.sources.<route>.json` in `update`, and sends `widget.act("<action>", { name: value })` from a handler. A
widget can show several servers with `sources.max` (up to 20): `ctx.connections` has each one. `widgets/proxmox-nodes` is a
complete example; `setup` gives the Connection form your own steps and labels, and `test` the route **Save and test** asks.

An SNMP device (a switch, a UPS, a NAS) is a `"protocol": "snmp"` source with the `"snmp-community"` (v2c) or `"snmp-usm"`
(SNMPv3) auth, the `snmp` permission, `snmp.oids` (the subtrees you read, such as `"1.3.6.1.2.1.25"`) and a connector that
reads it with `connector.snmp.get/next/bulk/walk`. The user enters `host[:port]` and the community, or the SNMPv3 user and its
passphrases; the app adds them and your connector gets only the values. See
[SNMP devices](../docs/package-format.md#snmp-devices).

A server with its own certificate: the user pastes its CA certificate in the Connection section, and the connection trusts that
one only. Nothing in the manifest changes.

Pictures from the server (posters, covers) are `image` nodes with `src: "source:<path>"`, on the routes `images` declares (with
the `images` permission), or `source:https://…` on one of the connector's hosts. Video is a `video` node: `src:
"stream:<id>?name=value"` plays one of the manifest's `streams` (the `stream` permission), `media:<path>` a file its `media`
patterns allow (the `media` permission). The app's server relays both with the credential; it starts muted, an MJPEG stream shows
as a picture, and `onEnd`/`onError` name handlers.

## Writing a connector

When `data` routes aren't enough, the widget gets a connector: a long-lived script in the app's server. It starts when a placement
first reads it, keeps its variables, timers and sockets, and stops two minutes after the last read. Declare it, and drop `data`:

```json
"connector": { "entry": "connector.js", "hosts": ["https://api.example.com"], "commands": ["restart"] }
```

```js
/// <reference path="./connector.d.ts" />
connector.onCommand("restart", async (args) => {
  const r = await fetch("api2/json/nodes/" + args.node + "/status", { method: "POST", body: { command: "reboot" } });
  return r.ok;
});
setInterval(async () => {
  const nodes = (await (await fetch("api2/json/nodes")).json()).data;
  connector.emit({ nodes: nodes.map((n) => ({ name: n.node, cpu: n.cpu })) });
}, 10000);
```

- `fetch(path)` goes to the placement's connection, signed by the app (`{ connection: i }` picks another); a full URL must be on
  one of `hosts`. It answers a `Response`: `status`, `ok`, `headers.get`, `text()`, `json()`, `arrayBuffer()`.
- `WebSocket`, `setTimeout`/`setInterval` (100 ms at the fastest) and `console` work as on the web. `console` lines and errors show
  in the widget's Console, on its Data tab.
- `connector.emit(data)` is what the view reads as `ctx.sources.connector.json`, in `update`.
- `connector.onCommand(name, fn)` answers the view's `widget.command(name, args, "done")`: what `fn` returns reaches `on.done` as
  `event.data` (or `event.error`).
- `connector.storage.get/set` keeps JSON across restarts; `connector.connection(s)` gives each connection's name and address.
- Each call into the script has 2 s; the script has 32 MiB and 8 fetches in flight. It never sees the key.

The exact API is `example/connector.d.ts`; copy it beside your connector.

**Settings from the server.** A `choice` or `multi` setting with `"dynamic": true` gets its options from the widget: call
`widget.offer("camera", cameras.map((c) => ({ value: c.id, label: c.name })))` in `update`. The inspector shows them, and the
pick comes back in `ctx.settings`; `update` runs again when settings change (`"settings"` in `ctx.changed`).

## Porting from Dashledge

A Dashledge plugin ports with its logic intact; the view is rewritten, since nothing here runs in an iframe.

| Dashledge | InfoPanel Studio |
| --- | --- |
| `Dashledge.onData(fn)` in the view | `update` reading `ctx.sources.connector.json` |
| `Dashledge.action(...)`, `Dashledge.command(...)` | `widget.act(...)`, `widget.command(name, args, reply)` |
| `dashledge.*` in the connector | `connector.*` (`emit`, `onCommand`, `storage`, `connection`) |
| A collector | A connector (only HTTP and WebSocket: no files, processes or Node APIs) |
| The view's iframe (HTML, CSS, DOM scripts) | A tree of nodes, or `html` markup, with `widget.css`; no DOM, events go to `on` |
| `settings.offer` | `widget.offer` and `"dynamic": true` |

`fetch`, `WebSocket`, timers and `console` in the connector keep their shapes, so most connector code moves over as it is.

## Designing for panels

- **Sizes.** `size.default` and `size.min` are in grid cells. A 1×1 cell is small on a 7" panel: test the smallest size your
  `min` allows. `ctx.size` (`xs`, `sm`, `md`, `lg`) and `ctx.w`/`ctx.h` say how much room there is, in the content's px; a large
  zone zooms its content, by `ctx.zoom`, so the box is `ctx.screenW` × `ctx.screenH` CSS px on the screen. A view may return
  `{ title, compact, body }`, and the shell shows `compact` (a label and a value) when the box is too small for `body`.
- **Glanceable.** One big number reads from across a room; three small ones don't. Use `tone: "warn" | "crit"` for state rather
  than your own colors, so themes and accessibility settings apply.
- **Calm.** A tick (`every`, at least 33 ms) costs CPU on a kiosk that runs all day; update on new readings instead when you can.
  A step has a 4 ms budget on average (the rule is in [docs/package-format.md](../docs/package-format.md#what-the-view-adds));
  the Console shows your step time against it.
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
