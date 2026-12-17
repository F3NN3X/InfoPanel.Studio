# Package format

A **package** is how a widget or a theme travels: a folder, or a ZIP of one, with a manifest at its top. One format serves both kinds, built-in or third-party, installed from a file or from Themely. This document is the contract. The `sidegrid-package` crate (`src-tauri/crates/sidegrid-package`) implements it, and is the only validator: the app's server and Themely's checks run the same code, so they can't disagree.

Status: format 1. The app reads it: widget packages run as scripted widgets (Phase 4), theme packages are worn as themes (Phase 3), and both install from a file, from Themely or from a folder under test ([plugin-packages.md](plugin-packages.md)). The app ships no theme packs of its own: the 13 it once had are theme packages now (`theme.f3nn3x.<name>`, in F3NN3X/infopanel-themes). Recipes (`manifest.json`, kind `recipe`), code widgets (kind `code`) and theme packs imported on the Theme page (`pack.json` without `theme.json`) keep their current formats, and stay readable.

- [Layout](#layout)
- [The header both kinds share](#the-header-both-kinds-share)
- [widget.json](#widgetjson)
- [theme.json](#themejson)
- [Grants](#grants)
- [Archive rules](#archive-rules)
- [Signatures](#signatures)
- [The Themely catalog](#the-themely-catalog)
- [Changes to this format](#changes-to-this-format)

## Layout

```
my-widget/
  widget.json        the manifest (or theme.json for a theme; never both)
  widget.js          the files the manifest names, anywhere below the folder
  widget.css
  assets/icon.svg
  package.minisig    optional: the publisher's signature
  themely.json       optional: Themely's countersignature
```

A ZIP holds the folder's contents at its root, or inside one top folder. The manifest is a file of the package like any other, so it is covered by the signature. `package.minisig` and `themely.json` are outside what they sign.

## The header both kinds share

| Field | Required | Rule |
| --- | --- | --- |
| `apiVersion` | yes | `1` |
| `id` | yes | `plugin.<publisher>.<name>` for a widget, `theme.<publisher>.<name>` for a theme. `publisher` is `[a-z0-9][a-z0-9-]{0,31}`, `name` is `[a-z0-9][a-z0-9-]{0,47}`. The app's own bundled packages keep their current ids (`Clock`, `classic`) and are checked with `--bundled`; no other package may use a bare id. |
| `title` | yes | 1–60 characters, no `<`, `>` or control characters |
| `description` | no | Up to 300 characters, plain text |
| `version` | yes | `major.minor.patch`, each part up to 6 digits, with an optional `-pre` of up to 20 of `[0-9A-Za-z.-]` |
| `minAppVersion` | no | The oldest Sidegrid that can run it, in the same form. An older app refuses to install it and says to update. |
| `author` | no | A display name, 1–80 characters. Who *signed* the package comes from its signature, never from this field. |
| `homepage` | no | An `https://` URL of up to 200 characters |
| `license` | no | An SPDX expression of up to 64 characters, such as `MIT` or `OFL-1.1` |
| `icon` | no | A path in the package to an `.svg`, `.png` or `.webp` of up to 256 KiB |
| `tags` | no | Up to 8 tags of `[a-z0-9-]{1,24}` |
| `permissions` | no | Capabilities the package asks for, from its kind's list below. Each one is a [grant](#grants). |

**Reserved publishers.** `infopanel`, `infopanel-studio` and `themely` belong to the app's owner and to Themely. Only a package signed by the owner's or Themely's key may use them. Themely refuses listings that use them from anyone else.

**Unknown fields are refused** at every level, so a typo can never silently change what a package may do. A field this format adds later needs a `minAppVersion` of at least the release that reads it.

## widget.json

```json
{
  "apiVersion": 1,
  "id": "plugin.alice.gpu-temps",
  "title": "GPU temperatures",
  "description": "Hotspot, memory and core temperatures with a 10-minute trend.",
  "version": "1.0.0",
  "minAppVersion": "1.5.0",
  "author": "Alice",
  "license": "MIT",
  "icon": "assets/icon.svg",
  "category": "System",
  "view": { "script": "widget.js", "css": "widget.css" },
  "size": { "default": [2, 2], "min": [1, 1] },
  "reads": ["libre.gpu.", "hwinfo.gpu."],
  "settings": [
    { "id": "units", "label": "Units", "type": "choice", "default": "c",
      "options": [{ "value": "c", "label": "Celsius" }, { "value": "f", "label": "Fahrenheit" }] }
  ],
  "permissions": ["storage"]
}
```

| Field | Required | Rule |
| --- | --- | --- |
| `category` | no | One of the app's categories (`System`, `Storage`, `Network`, `Info`, `Media`, `Gaming`, `Streaming`, `Generic`) or a new name of 1–24 characters, which makes its own group |
| `view` | yes | Exactly one of: `{"recipe": "<path>.json"}`, a declarative recipe (`src/widgets/recipe/recipe.schema.json`); or `{"script": "<path>.js", "css"?: "<path>.css"}`, a scripted widget. The script runs in the QuickJS guest, never in the page. The CSS is scoped to the widget's box by the app. |
| `size` | yes | `default` and `min` as `[cols, rows]`, 1–12 each, with `min` no larger than `default`. Optional `max`. |
| `views` | no | Up to 8 named views the user can pick, `{"id": "[a-z0-9-]{1,24}", "label": "…"}`, the first being the default |
| `reads` | no | Up to 16 sensor key prefixes the widget may read, such as `libre.gpu.`. Each is 2–64 characters of `[A-Za-z0-9._-]` and ends with `.`. A widget with no `reads` gets no sensor data. |
| `fast` | no | `true` for 10 updates a second instead of 1, for audio meters. A grant of its own. |
| `settings` | no | Up to 24 per-placement settings (see below) |
| `sources` | no | Connections to a user's server (see below) |
| `data` | no | Declarative routes: up to 16 `{"id", "path", "every"}`, with `path` relative to the connection's address and `every` 2–3600 seconds. They must return JSON. Needs `sources`. |
| `actions` | no | Up to 16 `{"id", "method": "POST" \| "PUT" \| "DELETE", "path", "body"?}`. `{name}` placeholders take 1–128 of `[A-Za-z0-9._:-]` from the widget, but not dots alone. Needs `sources`. |
| `connector` | no | `{"entry": "<path>.js", "hosts"?: [origin], "storage"?: bytes, "commands"?: [name]}`, server-side JavaScript ([below](#connectors)). `hosts` are up to 8 bare origins, such as `https://api.example.com`, and are grants. `storage` is at most 1 MiB (64 KiB when left out). `commands` are up to 16 names of `[a-z][a-z0-9-]{0,31}`. A widget with a connector has no `data`: the connector fetches instead. It goes with a script view, not a recipe. |
| `images` | no | Up to 16 patterns the widget may load pictures from: a route on its connection (`api/covers/*.jpg`), or an `https://` URL on one of `connector.hosts` (`https://img.example.com/logos/*.png`). `*` matches within one path segment. Needs the `images` permission. |
| `streams` | no | Up to 8 live streams on the connection, `{"id": "[a-z][a-z0-9-]{0,31}", "path", "transport"?: "http" \| "websocket"}`. `path` is a route with `{name}` placeholders, filled from the `video` node's query. `transport` is `http` when left out. Needs `sources` and the `stream` permission. |
| `media` | no | Up to 16 patterns of files a `video` node may play: a route on the connection (`api/clips/*.mp4`), or an `https://` URL on one of `connector.hosts`. A route needs `sources`; a URL doesn't. Needs the `media` permission. |
| `snmp` | no | `{"oids": [...]}`: 1–32 dotted OID subtrees of at least six arcs, such as `1.3.6.1.2.1.25`, that the connector may read ([SNMP devices](#snmp-devices)). Needs the `snmp` permission and `sources.protocol: "snmp"`. |
| `displayName` | no | `{"serverField": "system.name"}`: the dot path (up to 6 names of `[A-Za-z0-9_-]`, 1–64 each) in the connector's emit where the server reports its own name. A connection's shown name is the user's name for it, else that field, else the address's host. Needs `sources`. |

**Settings.** Each one is `{"id": "[a-z][a-zA-Z0-9]{0,31}", "label": 1–40 chars, "type", "default"?, "help"?: up to 240 chars}`, plus the fields of its type:

| `type` | Extra fields |
| --- | --- |
| `text` | `maxLength` 1–1024, `placeholder`? |
| `number` | `min`?, `max`?, `step`? |
| `toggle` | none |
| `choice` | `options`: 2–24 `{"value": [A-Za-z0-9._:@/-]{1,128}, "label"}`; `dynamic`? |
| `multi` | `options` as for `choice`, and `dynamic`?; the value is a list, and `["*"]` means all |
| `color` | none; the value is a hex or CSS color the app checks |
| `sensor` | `prefix`?, which must sit under one of `reads`; the user picks a sensor key |

**Dynamic settings.** A `choice` or `multi` with `"dynamic": true` gets its options from the widget, which reads them from the
server (cameras, channels, teams) and offers them with `widget.offer(<setting id>, [{ value, label }])`: at most 200, values cut to
128 characters and labels to 80. Its `options` are optional, and are what the inspector shows until the widget offers its own. Its
`default` may be any value (a list of values for `multi`), not only one of `options`.

A setting may also carry `role`: `"place"` (the server's weather feed looks it up) or `"host"` (the ping feed probes it). These need the `weather` and `ping` permissions.

**Sources.** `{"min": 0–4, "max": 1–20, "auth", "protocol"?: "http" | "snmp", "test"?: [path], "types"?: [...], "setup"?: {...}, "address"?: "path" | "origin"}`. `protocol` is `http` when left out; `snmp` makes the connections SNMP agents ([SNMP devices](#snmp-devices)). The `auth` forms are:

| `auth` | Sends |
| --- | --- |
| `"none"` | nothing |
| `"bearer"` | `Authorization: Bearer <key>` |
| `"basic"` | `Authorization: Basic` with the saved username and key |
| `{"header": "X-Api-Key", "format"?: "Token {key}"}` | a header, shaped by `format` with `{key}` and `{user}` |
| `{"headers": {"<Name>": "<template>", …}}` | 1–4 headers, each template up to 200 characters with `{key}` or `{user}` |
| `{"query": "apikey"}` | a query parameter on every request |
| `{"login": {"path", "body"?: "form" \| "json", "fields", "session": "cookie" \| {"token": "/json/pointer", "header"?, "format"?}}}` | signs in, then sends the session |
| `{"file": {"path": "~/…", "origin": "https://…", "headers": {"<Name>": "… {/json/pointer} …"}}}` | 1–4 headers filled from another app's sign-in file, to `origin` only |
| `"snmp-community"` | an SNMP v2c community (`protocol: "snmp"` only) |
| `"snmp-usm"` | an SNMPv3 user: username, security level, protocols and two passphrases (`protocol: "snmp"` only) |

No header form may name `Host`, `Cookie`, `Content-Length`, `Transfer-Encoding`, `Connection`, `Upgrade`, `TE` or
`Proxy-Authorization`.

The app runs it as follows (connections.rs). A connection is saved per user with its address, an optional username and the
credential, which the server seals (DPAPI on Windows) and adds to requests itself. The guest gets each `data` route's answer as
`ctx.sources[<id>]` (`{ ok, json?, status?, error?, at }`, with `source:<id>` in `ctx.changed`), and sends an action with
`widget.act(<id>, params)`. Answers are read up to 8 MiB, with a 15 s timeout and no redirects. `format` may use `{key}` and
`{user}`, so Proxmox's token is `{ "header": "Authorization", "format": "PVEAPIToken={user}={key}" }` with the token id as the
username. `headers` sends a key pair in two headers, such as Alpaca's
`{ "APCA-API-KEY-ID": "{user}", "APCA-API-SECRET-KEY": "{key}" }`.

A `login` connection posts its `fields` (`{user}` and `{key}` filled in, as a form or JSON) to `path`, keeps the session it gets
(its cookies, or the token at the JSON pointer, sent in `header` shaped by `format`, `Authorization: Bearer {token}` by default)
for 20 minutes, and signs in again once when a request is refused. After a refused sign-in, the next waits 15 s, so a wrong
password can't lock the account; saving the connection again clears the wait.

A `file` connection reads a JSON file another app keeps its sign-in in, such as `~/.claude/.credentials.json`. `path` is under
the user's home folder (`USERPROFILE` on Windows), up to 200 characters, each part `[A-Za-z0-9._-]` and never `.` or `..`. The
file must be a regular file (not a link) of at most 64 KiB. It is read at each request, so a token the other app refreshes is
picked up. Each `{/json/pointer}` in a header's template is the string or number at that pointer. A header may also be fixed
text (an API version, say), but at least one must read the file, and none may use `{key}` or `{user}`. The headers go to `origin` (an `https://` origin) only: a request anywhere else on that connection is refused.

A connection's server certificate is the user's choice, never the manifest's: the user may paste the server's CA certificate
(PEM, up to 16 KiB), which is then the only one that connection trusts for `https`, or, as a last resort, accept the server's
own certificate unchecked.

A placement may have up to `sources.max` connections (the user adds them in its Connection section): the first's routes are
`ctx.sources`, every one's name and routes are `ctx.connections`, and `widget.act(id, params, index)` sends to the one at `index`.

`types` lets one widget serve several products. Each is `{"id", "label", "auth"?, "test"?, "setup"?}`. `setup` holds the connection form's texts: `intro` (300), `steps` (up to 6 of 240), `link` `{label, url}`, and `address`, `username`, `credential`, `privacy` (an `snmp-usm` connection's privacy passphrase, and only there) and `name`, each with `{label, placeholder, hint}`. They follow Dashledge's [`sources.setup`](https://github.com/dgruhin-hrizn/dashledge/blob/main/widgets/example/README.md#widgetjson) limits. Credentials stay in the app's server. Neither the widget nor its connector ever sees them.

Pictures (posters, covers, thumbnails) are `image` nodes, or `<img>` in markup, with `src: "source:<path>"` for a path on the
connection or `source:https://…` for a URL on one of `connector.hosts`. The server fetches it when it matches one of the
manifest's `images` patterns (`*` within one segment) and the widget asks for the `images` permission: a path with the
connection's credential, a URL with none and on public addresses only. It serves only PNG, JPEG, WebP or GIF, at most 4 MiB (an
SVG is a document, so it isn't).

**Streams and media.** A `video` node plays `stream:<id>?name=value&…` (one of `streams`, its path's `{name}`s filled from the
query) or `media:<path>` (a file a `media` pattern allows, on the connection, or `media:https://…` on a connector host). The
server relays it as it comes, with the connection's credential, and passes the page's `Range` on so a clip can seek. The answer
must be video, audio, a JPEG or an MJPEG stream (`multipart/x-mixed-replace`); an MJPEG stream shows as a picture. At most 8
relays are open at once. A `websocket` stream is not relayed: the widget's connector opens it with `WebSocket` and emits what it
needs.

### SNMP devices

Switches, routers, UPSes and NAS boxes speak SNMP over UDP, not HTTP. A widget reads them with `"protocol": "snmp"` in
`sources`, one or both SNMP auths (typically as two `types`, so the user picks the version), the OID subtrees it reads, and a
connector:

```json
"sources": { "min": 1, "max": 4, "protocol": "snmp", "auth": "snmp-community",
  "types": [{ "id": "v2c", "label": "SNMP v2c" }, { "id": "v3", "label": "SNMP v3", "auth": "snmp-usm" }] },
"snmp": { "oids": ["1.3.6.1.2.1.1", "1.3.6.1.2.1.25", "1.3.6.1.4.1.2021.4"] },
"displayName": { "serverField": "system.name" },
"connector": { "entry": "connector.js" },
"permissions": ["snmp"]
```

- SNMP v2c and v3, not SNMPv1 (no GetBulk, no 64-bit counters; nearly every device with v1 has v2c). v3 is USM with
  noAuthNoPriv, authNoPriv or authPriv; authentication MD5, SHA-1, SHA-224, SHA-256, SHA-384 or SHA-512 (RFC 3414, RFC 7860);
  privacy DES, AES-128 (RFC 3826), AES-192 or AES-256 (net-snmp's `AES192`/`AES256`, the key extended as
  draft-blumenthal-aes-usm-04 does; Cisco's `AES192C`/`AES256C` are not spoken). The app discovers the agent's engine and keeps
  in step with its clock itself.
- The address is `host` or `host:port` (an IPv6 address in brackets with a port), port 161 when left out. The form asks for the
  community for `snmp-community`. For `snmp-usm` it asks for the username, the security level, the authentication and privacy
  protocols, and both passphrases (8–256 characters; `setup.privacy` sets the privacy field's texts). The community and the
  passphrases are sealed like any credential (DPAPI on Windows) and never reach the page, the view or the connector.
- `snmp.oids` are the subtrees the connector may read, matched by whole arcs: `1.3.6.1.2.1.10` is not under `1.3.6.1.2.1.1`.
  The app refuses any other OID and never sends a SET (it has no code that could). The install sheet lists each subtree, and
  each is its own [grant](#grants), so an update that reads one more asks the user again.
- The rules: `sources.protocol: "snmp"` takes the SNMP auths and no other, and the SNMP auths go with it alone. It needs the
  `snmp` permission, `snmp.oids` and a connector, and leaves out `test` (the Test button reads the agent's system group,
  `1.3.6.1.2.1.1`, and says its sysName), `address`, `data`, `actions`, `streams`, and `images` or `media` on the connection,
  which are HTTP; pictures and files on `connector.hosts` are fine.
- The connector reads with `connector.snmp` (below); `fetch` and `WebSocket` to an SNMP connection are refused. Its
  `connection.address` is `host:port`. Set `displayName.serverField` to where the connector emits sysName, so a connection the
  user leaves unnamed shows the device's own name.

### Connectors

A `connector` is the widget's own JavaScript in the app's server (connector.rs), in QuickJS with no files, processes, modules or
network of its own. It is a long-lived script: one runs per package and set of connections, shared by every placement that uses
that set, from the first read of its sources until two minutes after the last. It also stops when its package changes, and with
the server. One that stopped, or threw, is started again no sooner than 30 s after it last started; until then the widget gets
why it stopped.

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

The exact API is in `widgets/example/connector.d.ts`:

| API | What it does |
| --- | --- |
| `fetch(url, { method?, headers?, body?, connection?, timeout? })` | A `Promise` of a `Response` (`status`, `ok`, `headers.get(name)`, `text()`, `json()`, `arrayBuffer()`). A relative path, or a URL on a connection's origin, goes to the placement's connection at index `connection` (0 by default), signed by the server. Any other URL must be on one of `hosts`, is unsigned, and reaches public addresses only. `GET`, `POST`, `PUT`, `PATCH`, `DELETE` or `HEAD`; a body that isn't a string is sent as JSON, at most 1 MiB. No redirects, 8 MiB answers, 15 s or `timeout` (1–120 s), at most 8 in flight. Credential and transport headers (`Authorization`, `Cookie`, `Host`, …) are dropped. |
| `WebSocket(url, { connection? })` | `ws://`, `wss://` or a path on the connection, by the same rule as `fetch`; on the connection it is signed as a request is. `onopen`, `onmessage` (text or `ArrayBuffer`), `onclose`, `onerror`, `send`, `close`. At most 8 open. |
| `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval`, `queueMicrotask` | Timers. An interval runs every 100 ms at the fastest. At most 64 at a time. |
| `console.log/info/warn/error/debug` | Lines shown in the widget's Console (its Data tab), with the connector's errors: the last 50, 500 characters each. |
| `connector.emit(data)` | What the view reads as `ctx.sources.connector.json` (JSON, at most 1 MiB). The page reads it every 5 s. |
| `connector.onCommand(name, async (args) => value)` | Answers one of the manifest's `commands`, sent by the view's `widget.command(name, args, reply)` or `widget.act(name, args)`. The value it returns or resolves to is the answer; a throw is the error. Unanswered after 30 s, the command fails. |
| `connector.storage.get(key)`, `.set(key, value)` | JSON kept across runs and restarts, in `DATA_DIR/connector-storage`, at most `storage` bytes. |
| `connector.connection`, `connector.connections` | The placement's first connection (null when there is none) and every one it holds, in order: `name`, `address` (ending in `/`; an SNMP agent's is `host:port`) and `type`. Never a credential. |
| `connector.snmp.get(oids, options?)`, `.next(oids, options?)` | For an [SNMP widget](#snmp-devices): a GetRequest, or GetNextRequest, for 1–64 dotted OIDs (a string or a list), each inside `snmp.oids`. `next` gives the value after each; one that lands outside `snmp.oids` comes back as `endOfMibView` under the OID asked for. |
| `connector.snmp.bulk(oids, { nonRepeaters?, maxRepetitions? })` | A GetBulkRequest: `maxRepetitions` 1–50 (10 by default). Values outside `snmp.oids` are dropped. |
| `connector.snmp.walk(oid, { limit? })` | Every value under one OID, in order, by GetBulk: up to `limit` (500 by default, 2000 at most), or what came in 20 s. |

Each `connector.snmp` call resolves with a list of `{ oid, type, value, hex? }` or rejects with an `Error` in plain words (no
answer in its tries, a refused passphrase, an unknown user, an OID outside `snmp.oids`). `type` is `integer`, `string`, `oid`,
`ipaddress`, `counter32`, `gauge32`, `timeticks`, `counter64`, `opaque`, `null`, `noSuchObject`, `noSuchInstance` or
`endOfMibView`. `value` is a number, or a string for `string`, `oid`, `ipaddress` and `counter64` (decimal: it can pass 2^53),
and null for a string that isn't UTF-8 (such as a MAC address), `opaque`, `null` and the exceptions; `hex` carries the bytes of a
`string` or `opaque` in lowercase hex. Options for each: `connection` (an index into `connector.connections`, 0 by default),
`timeout` per try in ms (1000–10000, 2000 by default) and `retries` (0–2, 1 by default). An answer is one UDP datagram (up to
65,507 bytes), a call's values at most 4 MiB, and a value that repeats the community or a passphrase has it masked with `*`. 4
reads run at a time per connector and 64 wait; past that a call rejects with "SNMP is busy".

Every call into the script (its first run, a timer, a fetch's answer, a socket frame, a command) has 2 s before it is
interrupted. The script has 32 MiB, a 512 KiB stack and up to 512 KiB of source: a larger `connector.js` never starts, and the
widget gets "the connector's script is too large" (pack big tables, varints in a string say, rather than shipping JSON). The key
never reaches it: an answer, a header or a socket frame that echoes the credential has it blanked.

The view reads `ctx.sources.connector` as `{ ok, json?, rev, at?, error? }`: `ok` is false, with `error`, until the first emit and
after the connector stops.

### What the view adds

The view (`view.script`) is the scripted widget's guest; its full API is in `widgets/example/infopanel.d.ts`. What these fields
connect to:
- `widget.command(name, args, reply?)` sends a connector command; its answer comes to the handler `on[reply]` as `event.data`, or
  `event.error` when it failed. With `widget.act`, at most 8 a step (the 9th throws); args are JSON of at most 16 KiB.
- Every action and command a step asks for is sent, in order, the first `update`'s included. One asked for before the placement's
  page listens waits for it (64 at most, each up to 10 s); the page sends 8 at a time, the rest 33 ms later. A command that can't
  be sent (nothing took it in 10 s, too many waiting) comes back to `on[reply]` with `event.error`, so a reply handler always hears
  back, and the Console says why. A view need not ask again in case the first ask was lost.
- `widget.offer(setting, options)` offers a dynamic setting's options, as above.
- `update` runs when readings or sources change, and when the placement's settings do, with `"settings"` in `ctx.changed`.
- **The box and the zoom.** `ctx.w` and `ctx.h` are the box in the content's px, what the layout, `@container` queries and a
  `canvas` work in. A zone larger than the 500 × 320 design size zooms its content (up to 2.5×, with the screen's Size % on top),
  so a 320 px zone at 1× and a 900 px zone at 2.8× both reach the view as about 255–320 px of content. `ctx.zoom` is that zoom (1
  unzoomed), and `ctx.screenW` and `ctx.screenH` are the box on the screen in CSS px (`w * zoom`, `h * zoom`, rounded). A view that
  scales its type or thresholds to the panel reads them rather than guessing the zoom from `ctx.h`. A zoom change is a box change:
  `update` runs, as for a resize.
- **The step budget.** A step (a placement's `update`, handler or tick, with its `view`) should take 4 ms on average, so widgets
  don't eat the panel's frames. The app sends a widget's steps in batches and judges each batch by its time per step (mounts
  aside); the Console shows the median and slowest. The widget's first 5 batches aren't judged: a worker that has just started
  runs them 2–3× slower. After them the widget stops, in every placement, when 5 batches in a row run over 4 ms a step, or when
  its last 20 average over 4 ms a step; one slow step doesn't stop it. A runaway doesn't wait for that: a batch is interrupted
  past 40 ms a step (500 ms in all), and the widget stops. Parsing the reading counts too (a 70 KB reading takes QuickJS about
  3 ms), so keep a reading near 20 KB. `LIMITS` in `src/widgets/scripted/protocol.ts` holds these numbers.
- **Markup.** One `html` node holds at most 20,000 characters, and a tree at most 600 nodes; past either the view is refused. The
  sanitizer drops elements it doesn't know (`article`, `main`, `aside`, `nav`, `a`, `input`…), keeping their children, and drops
  `<script>`, `<style>`, `<iframe>`, `<foreignObject>` and `<use>` with their content: draw each shape where it's used. An
  attribute keeps 2,000 characters, except an SVG `d` or `points` that holds only numbers and path commands, which is kept whole
  (the 20,000 above bound it), so a chart line needn't be split.
- **Markup fills its box only when told to.** The body is a column (`display: flex; flex-direction: column`), and an `html` node's
  wrapper is as tall as its content, so a root at `height: 100%` collapses. Give the node a `cls` whose rule is `flex: 1 1 auto`
  (with `min-height: 0`), or size the root in container units (`100cqh`).
- Markup keeps a `style` attribute, rebuilt from an allow-list of layout, box, type and colour properties and `--custom` ones
  (`sanitizeStyle` in `src/widgets/scripted/sanitize.ts`): never `url()`, `expression()`, `image-set()`, `@`, `\`, a comment or
  `!important`, and `position` only `static`, `relative` or `absolute`. `<img src>` takes a package file or a `source:` picture.
- `widget.css` may use `@media`, `@supports`, `@container`, `@keyframes` and `@font-face`. The widget's box is a size container,
  so `@container (min-width: 400px)` reads the widget's own size. A `@font-face` `src` names a font file in the package's
  `assets/` (`url("assets/x.woff2")`), and its family is renamed per widget, as `@keyframes` names are. No other `url()`.

### The server's routes

The page reaches a package's connections through these (connections.rs). Writes need `X-Dashboard-Package: 1` from this
computer; reads are open to the LAN's kiosks, as the package's files are.

| Route | What it does |
| --- | --- |
| `GET /api/sources/<package>?connection=<id>` | The `data` routes' answers on that connection; for a package with a connector, its `connector` source, for the placement's ids comma-separated (it starts the connector) |
| `POST /api/sources/<package>/actions/<id>?connection=<id>` | One of `actions`, `{ params }` filling its placeholders; for a package with a connector, the command `<id>` |
| `GET /api/sources/<package>/image?connection=<id>&path=<path>` | A picture: `path` is a route on the connection or an `https://` URL on a connector host, as `images` allows |
| `GET /api/sources/<package>/stream/<id>?connection=<id>&<name>=<value>` | One of `streams`, relayed |
| `GET /api/sources/<package>/media?connection=<id>&path=<path>` | A file `media` allows, relayed with the page's `Range` |
| `GET /api/sources/<package>/log` | The connector's console lines and errors, newest last (the widget's Console) |

### Widget permissions

| Permission | Lets the widget |
| --- | --- |
| `storage` | Keep up to 64 KiB per placement and 256 KiB per widget across restarts |
| `images` | Load pictures through the app from the patterns in `images` |
| `stream` | Play the live streams in `streams`, relayed by the app's server |
| `media` | Play the files the `media` patterns allow, relayed by the app's server |
| `keyboard` | Open the touch keyboard for text entry |
| `island` | Provide a Dynamic Island source |
| `alerts` | Raise alerts on the screen |
| `media-keys` | Send play, pause, next and previous to the system |
| `weather` | Read the server's weather feed for `role: "place"` settings |
| `ping` | Have the server probe the hosts in `role: "host"` settings |
| `devices` | Read device batteries |
| `audio` | Read audio meter levels and change device volumes |
| `snmp` | Read the SNMP devices of its connections, within `snmp.oids` ([SNMP devices](#snmp-devices)) |

## theme.json

```json
{
  "apiVersion": 1,
  "id": "theme.alice.night-shift",
  "title": "Night Shift",
  "version": "1.2.0",
  "license": "OFL-1.1",
  "look": "look.json",
  "pack": "pack.json",
  "permissions": ["fonts", "script"]
}
```

| Field | Required | Rule |
| --- | --- | --- |
| `look` | yes | The Look (`src/looks/look.schema.json`): tokens, variants and layouts |
| `pack` | no | The pack (`src/looks/pack.schema.json`): CSS, stage, frame, ornaments, motion, fonts and script. Without it, the theme is a plain Look. |

The pack's own files (`pack.css`, `assets/*`) are named inside `pack.json` and checked by the pack rules (`src/looks/pack-validate.ts`: CSS scope, contrast, font licences, SVG safety, the render check). Those content checks stay in TypeScript for now. `sidegrid-package` checks the envelope, the archive and the grants, and that each one the pack needs is asked for:

| Permission | Needed when `pack.json` has |
| --- | --- |
| `fonts` | `fonts` (embedded woff2 files) |
| `script` | `script` (an effects script; the user is asked again before it runs) |
| `stage` | `stage.layers` or `stage.effects` (page layers and effects) |

## Grants

A **grant** is one thing a package may do, written as a string. The grant set is what the install sheet lists and what an update compares, and Themely signs a hash of it.

| Grant | From |
| --- | --- |
| `permission:<name>` | each entry in `permissions` |
| `sensors:<prefix>` | each entry in `reads` |
| `fast` | `fast: true` |
| `connection:<auth>` | `sources` with each distinct auth form, written as `none`, `bearer`, `basic`, `header:<name>`, `headers:<Name>,<Name>` (the names in the manifest's order), `query:<name>`, `login:<path>`, `file:<path>@<origin>`, `snmp-community` or `snmp-usm` |
| `action:<METHOD> <path>` | each entry in `actions` |
| `host:<origin>` | each entry in `connector.hosts` |
| `connector` | a `connector` |
| `image:<pattern>` | each entry in `images` |
| `stream:<path>` | each entry in `streams`, its route as written (placeholders and all) |
| `media:<pattern>` | each entry in `media` |
| `snmp:<oid>` | each subtree in `snmp.oids` |

`grantsHash` is the SHA-256, in lowercase hex, of the grants sorted by byte value and joined with `\n`. **An update needs the user's approval when it adds a grant**, meaning any grant not in the installed version's set. An update that adds none may install itself.

## Archive rules

- Whole package: at most 8 MiB, 256 files, 4 MiB per file. The app may set a lower cap per kind.
- Allowed extensions: `json`, `js`, `ts`, `css`, `svg`, `png`, `jpg`, `webp`, `gif`, `woff2`, `txt`, `md`, `minisig`, plus `LICENSE`/`LICENCE`/`COPYING` with no extension. Nothing else. A `.ts` file (TypeScript sources and declarations, such as `infopanel.d.ts` and `connector.d.ts`) is kept for authors and never served.
- Paths:
  - relative, with `/` separators;
  - each segment is 1–64 characters of `[A-Za-z0-9._-]`, not `.` or `..`, and doesn't start with `.`;
  - no Windows device names (`CON`, `NUL`, `COM1`, …);
  - at most 8 levels deep.
- No links. No directories as entries with data. No two paths that differ only in case.
- OS clutter that archivers add on their own (`__MACOSX/`, `.DS_Store`, `Thumbs.db`, `desktop.ini`) is dropped quietly. A folder's dotfiles and dot-folders (`.git`, `.vscode`) are left out when it's read or packed.
- Exactly one manifest, at the root: `widget.json` or `theme.json`. A ZIP may wrap everything in one top folder, which is removed. Any other layout is refused.
- Every file the manifest names must exist. A file nothing names is allowed (a README, sources, `LICENSE`).
- `pack` builds a deterministic ZIP from a folder:
  - files in byte order of their paths;
  - a fixed timestamp (1980-01-01 00:00);
  - stored, no compression flags varying by platform;
  - no extra fields.
  The same folder always gives the same bytes and the same SHA-256.

## Signatures

**The signed manifest.** What a signature covers is computed from the files every time, never read from the package. It is the canonical JSON of:

```json
{ "format": 1, "kind": "widget", "id": "plugin.alice.gpu-temps", "version": "1.0.0",
  "files": [{ "path": "assets/icon.svg", "size": 913, "sha256": "…" }, { "path": "widget.js", "size": 4096, "sha256": "…" }] }
```

`files` lists every file except `package.minisig` and `themely.json`, in byte order of their paths. **Canonical JSON** (`sidegrid_package::sign::canonical_json`, unchanged from today's `widget_sign.rs`):
- object keys sorted, ASCII only;
- no whitespace;
- strings escaped as `JSON.stringify` does;
- numbers whole and non-negative.

`tests/fixtures/widgets/canonical-vector.json` is the test vector both sides must reproduce.

- **The publisher's signature** (`package.minisig`) is minisign's prehashed `ED` signature over `b"infopanel-studio package 1\n"` followed by the canonical manifest. The legacy `Ed` algorithm is refused.
- **Themely's countersignature** (`themely.json`) is `{"statement", "publisherKey"?, "minisign"}`. `minisign` is Themely's `ED` signature over `b"infopanel-studio package review 1\n"` followed by the canonical statement. The statement is:

```json
{ "kind": "widget", "packageId": "plugin.alice.gpu-temps", "version": "1.0.0",
  "manifestSha256": "<sha256 of the canonical manifest bytes, domain included>",
  "grantsHash": "<grantsHash>", "publisherKeyId": "<16 hex digits, minisign's id>" | null,
  "checksVersion": 1, "reviewLevel": "automated" | "reviewed",
  "sourceHash": "<sha256 of the ZIP Themely received>", "issuedAt": "<RFC 3339 UTC>" }
```

`publisherKeyId` is `null` when the package carries no publisher signature: Themely's account check vouches for the author, and authors don't need a minisign key to publish. When it names a key, `publisherKey` holds that key's line and `package.minisig` must verify with it. The statement has exactly these fields.

**Trust states.** The app works out a package's state on every read:

| State | Meaning |
| --- | --- |
| **Built-in** | Ships inside the app |
| **Verified** | Themely's countersignature holds, with `reviewLevel: "reviewed"`, over these exact files and grants, and so does the publisher signature it names |
| **Checked** | As Verified, but `reviewLevel: "automated"`: no person has reviewed it yet |
| **Signed** | The publisher's signature holds, from a key the user trusts in Settings › Widget publishers |
| **Unverified** | No signature, or one from a key the app doesn't know |
| **Modified** | A signature the app can check no longer matches the files |
| **Revoked** | Its key, its id and version, or its manifest hash is on a revoke list |

Modified and Revoked packages are refused, with the reason.

The theme packs' current scheme (`pack.minisig` and `themely.json` with the `infopanel-studio theme pack 1` and `pack review 1` domains, in `pack_trust.rs`) and the code widgets' signature inside `manifest.json` (`widget package 1`) stay readable for packages that use them.

## The Themely catalog

Themely publishes `catalog.json` and its signature `catalog.json.minisig`. The signature is Themely's `ED` signature over `b"infopanel-studio catalog 1\n"` followed by the file's exact bytes.

```json
{
  "schema": 1,
  "sequence": 418,
  "issuedAt": "2026-12-01T12:00:00Z",
  "expiresAt": "2026-12-31T12:00:00Z",
  "packages": [{
    "id": "plugin.alice.gpu-temps",
    "kind": "widget",
    "title": "GPU temperatures",
    "author": { "login": "alice", "verified": true },
    "latest": "1.0.0",
    "versions": [{
      "version": "1.0.0", "minAppVersion": "1.5.0",
      "sha256": "<sha256 of the ZIP>", "size": 18233,
      "grants": ["permission:storage", "sensors:hwinfo.gpu.", "sensors:libre.gpu."],
      "grantsHash": "…", "reviewLevel": "reviewed",
      "download": "/api/v1/packages/plugin.alice.gpu-temps/1.0.0.zip",
      "statement": "/api/v1/packages/plugin.alice.gpu-temps/1.0.0/themely.json"
    }],
    "pulled": [{ "version": "0.9.0", "reason": "Sent sensor names to an outside host", "at": "2026-11-20T09:00:00Z" }]
  }]
}
```

**The app accepts a catalog only when all of these hold:**
- its signature verifies with one of Themely's signing keys, as Themely's root-signed key list names them (see [Themely's keys](#themelys-keys));
- `schema` is one it knows;
- `sequence` is at least the highest it has seen;
- `expiresAt` is in the future.

An expired catalog still applies `pulled`, but offers no installs or updates. Within schema 1, the app ignores fields it doesn't know, so Themely can add display fields. A field the app must act on needs a new schema. A listing of a kind the app doesn't install (Themely also lists Rust Panel plugins, `kind: "plugin"`, with ids like `f3nn3x.themely.fps`) is skipped, and the rest of the catalog still holds; a malformed widget or theme listing still refuses the whole catalog.

### Themely's keys

Themely signs with two kinds of key, and the app treats them differently:
- **The root key** (`CE574864C4FFE2D0`) signs one thing only: the list of Themely's signing keys (`/api/v1/keys.json`). It is built into the app and changes only with an app release.
- **Signing keys** sign the catalog, the revoke list and every package's `themely.json`. The app doesn't build these in. It fetches the key list at start and every six hours, checks the root's signature over `"themely signing keys 1\n"` and the list's exact bytes, and trusts the keys the list names, minus any it lists as revoked. A list older than one already accepted is refused, and the accepted list is kept on disk so the app still verifies offline.

So when Themely replaces a signing key, the app picks up the new one from the list, with no app update. A signature from a key the app doesn't know yet makes it fetch the list once more before deciding. Until the app has accepted a list once, it falls back to the key Themely signed with before the list existed (`ACE656E8D1ADA8FA`), unless a list has revoked it.

**Before installing,** the app checks four things:
- the ZIP's SHA-256 is the listed one;
- the package's computed grants are the listed `grants`;
- the countersignature's `manifestSha256` matches the files;
- its `grantsHash` matches.

Download paths are relative to the catalog's origin. A redirect is refused unless Themely's API contract names the storage origin.

The HTTP API (listing details, downloads, sign-in, submissions) is Themely's to define. InfoPanel mirrors it as `docs/themely-contract.md`.

## Tools

- **`sidegrid-package`**, the crate's command line (`cargo build -p sidegrid-package`, run from `src-tauri/`):
  - `check <zip|folder> [--json]`: exit status 0 when the package passes, 1 when it's refused, with each problem on its own line. `--json` prints the report Themely stores, on success and on refusal alike: `tool`, `checksVersion` (it rises whenever a rule changes what passes, and Themely records it in the statement), `passed`, `issues` (`{severity, rule: "archive" | "manifest", file? | field?, message}`), and when it passed `kind`, `id`, `title`, `version`, `minAppVersion`, `grants`, `grantsHash`, `manifestSha256`, `files`, `bytes`, `signatures` (`publisher` key id, `countersigned`) and `manifest`.
  - `pack <folder> --out <zip>`: checks the folder, then writes the deterministic ZIP. It prints the id, version, `sha256`, `size`, `grants`, `grantsHash` and `manifestSha256`, which is what a catalog listing needs.
  - `manifest`: prints the signed manifest's bytes.
  - `verify`: prints the trust state against the keys given.
  - `diff <old> <new>`: the grants added and removed, for the review queue.
  - `catalog`: verifies a signed catalog.
- **`tools/packages/sign.mjs`**, the JavaScript signer for publishers and Themely: `package.minisig`, `themely.json` and the catalog's signature. It is a second, independent implementation of the signed bytes.
- **`tools/packages/snmpd-test.sh`** runs net-snmp's `snmpd` in a container on `127.0.0.1:16161` with a v2c community and an
  SNMPv3 user per security setup, and prints the command for the ignored `snmp_live` test, which reads each one with the app's
  client. `--remove` stops it. The `snmp_dump` ignored test walks a real device's subtrees and prints what it answers, for an
  author to see what a device exposes.
- **`npm run packages:fixtures`** rebuilds `tests/fixtures/packages` with throwaway keys. The crate's tests (`tests/fixtures.rs`) must reach the same verdicts on them, which holds the two implementations to one format.

## Changes to this format

The format is changed only in `sidegrid-package` and this document, together, with a test. When a change makes the checker accept packages that older apps refuse, ship the app first, then update Themely's checker. Fields are added, never repurposed. A new field comes with the `minAppVersion` that reads it.
