# Publishing a package on Themely

For authors: how a widget or theme package goes from a folder on your computer to the Marketplace in every Sidegrid. The
format itself is in [package-format.md](package-format.md), what a widget package can do in
[plugin-packages.md](plugin-packages.md), and the API between Themely and the app in [themely-contract.md](themely-contract.md).

The steps, in order:

1. [Get a publisher name and key](#1-a-publisher-name-and-key) on Themely.
2. [Build and test the package locally](#2-build-and-test-it-locally) in the app.
3. [Sign, check and pack it](#3-sign-check-and-pack).
4. [Submit it](#4-submit) and [approve and publish it](#5-review-and-publish).
5. [Ship updates](#6-updates) and know [what can go wrong](#7-when-something-is-refused).

You need a Themely account with author rights, Node.js, and for the checker a Rust toolchain (`cargo`), all from an
InfoPanel.Studio checkout (Sidegrid's repository).

## 1. A publisher name and key

Every package id names its publisher: `plugin.<publisher>.<name>` for a widget, `theme.<publisher>.<name>` for a theme. On
themely.dev, open **Author settings › Packages**:

1. **Claim your publisher name.** The page suggests one. Themely refuses a package whose publisher isn't yours
   (`namespace_denied`).
2. **Make a key pair.** For a real release, use minisign with a password, and keep the secret key outside every repository:

   ```
   minisign -G -p <publisher>.pub -s <publisher>.key
   ```

   For a quick test, `node tools/packages/sign.mjs --generate ~/.config/infopanel-publisher/<publisher>` writes an
   **unencrypted** pair (`<publisher>.pub`, `<publisher>.key`). `chmod 600` the `.key`. Never publish with a test key: revoke it
   in the dashboard and replace it before a real release.
3. **Add the key.** Paste the two lines of the `.pub` file into **Add a key**.
4. **Prove it's yours.** The page shows a challenge, `themely.dev publisher key for <your user id>`. Sign exactly that text,
   with no trailing newline, and paste the whole `.minisig` into the signature box:

   ```
   printf '%s' 'themely.dev publisher key for <your user id>' > challenge.txt
   minisign -S -s <publisher>.key -m challenge.txt          # writes challenge.txt.minisig
   ```

   Without minisign, `readSecretKey` and `signBytes` in `tools/widgets/minisign.mjs` make the same file (pre-hashed, with a
   trusted comment `timestamp:<unix>\tfile:challenge.txt\thashed`), and `verifyBytes` checks it against the `.pub`.

## 2. Build and test it locally

Start from `widgets/example` (a GPU temperatures widget that shows most of the API, with `infopanel.d.ts` and
`connector.d.ts` for your editor). Copy it and set `widget.json`'s `id` to `plugin.<publisher>.<name>`, its `title`,
`description`, `version` and `minAppVersion`. Keep `minAppVersion` at or below the app you test with: Sidegrid compares it as semver, so a beta
such as `1.4.0-beta.3` is older than `1.4.0` and won't install a package that needs `1.4.0`.

**A widget without a script** can be a recipe: set `view.recipe` to a `recipe.json` (the Widgets page's builder makes one; **Export**
gives you its file), with `images/` beside it for its pictures. The app checks it with the recipe rules and draws it with its own
blocks, and its options are the inspector's.

**A theme** starts from `themes/example` (Midnight: a Look, a pack with one font and one page layer). Its `theme.json`
names `look.json` and `pack.json`, which are a theme pack's files as the Theme page imports them
([building-an-advanced-theme-pack.md](building-an-advanced-theme-pack.md)), and asks for `fonts`, `stage` or `script` when the
pack uses them. Set its `id` to `theme.<publisher>.<name>`. Three rules the pack check holds a package to:
- List every file under `assets/` in `pack.json`'s `assets` (`{ "file", "bytes" }`), fonts and the script included.
- Don't write a `font-family` rule: the app writes it from `look.fonts`. A `pack.css` paints only the widget parts.
- Name fonts as your own (`pack-<publisher>-<name>`), never another pack's family (the Cyberspec package's are `pack-f3nn3x-cyberspec-…`).

The ids inside `look.json` and `pack.json` don't matter: the app checks them as `<publisher>-<name>` and wears the theme as its
package id.

**A widget that reads a server of the user's** (Proxmox, a NAS, a media server) declares `sources` (how to sign requests and the
connection form's texts), `data` (the routes the app's server polls) and `actions` (what it may send). For Proxmox:

```json
"sources": {
  "auth": { "header": "Authorization", "format": "PVEAPIToken={user}={key}" },
  "address": "origin",
  "test": ["api2/json/version"],
  "setup": {
    "intro": "Make an API token in Proxmox: Datacenter › Permissions › API Tokens.",
    "address": { "placeholder": "https://192.168.1.10:8006" },
    "username": { "label": "Token ID", "placeholder": "root@pam!studio" },
    "credential": { "label": "Token secret" }
  }
},
"data": [{ "id": "nodes", "path": "api2/json/nodes", "every": 10 }],
"actions": [{ "id": "start", "method": "POST", "path": "api2/json/nodes/{node}/qemu/{vmid}/status/start" }]
```

Your script reads `ctx.sources.nodes.json` in `update` (it is called when a route answers, with `source:nodes` in `ctx.changed`)
and sends `widget.act("start", { node, vmid })` from a button's handler. It never sees the address's key: the user enters it in
the widget's **Connection** section and the app's server adds it to each request.

**When routes aren't enough** (several calls, paging, a live socket, shaping an answer), add a `connector`: JavaScript that runs
in the app's server, not in the page. Drop `data`: the connector fetches instead.

```json
"connector": { "entry": "connector.js", "hosts": ["https://api.example.com"], "storage": 4096, "commands": ["restart"] }
```

```js
/// <reference path="./connector.d.ts" />
connector.onCommand("restart", async (args) => {
  const r = await fetch("api2/json/nodes/" + args.node + "/status", { method: "POST", body: { command: "reboot" } });
  return r.ok;                                                       // the view's reply handler gets it as event.data
});
setInterval(async () => {
  const nodes = (await (await fetch("api2/json/nodes")).json()).data; // on the connection, signed by the server
  connector.emit({ nodes: nodes.map((n) => ({ name: n.node, cpu: n.cpu })) });
}, 10000);
```

The connector is a long-lived script: it starts when a widget first reads it, keeps its variables, timers and sockets, and stops
two minutes after the last read. The view reads `ctx.sources.connector.json` (here `{ nodes }`) in `update`, and calls
`widget.command("restart", { node }, "restarted")` from a handler, with `on.restarted` getting the answer as `event.data`. Each
call into the script has 2 s, the script 32 MiB, and at most 8 fetches are in flight; only the `hosts` you declare are reachable
besides the connection. `console.log` lines and errors show in the widget's Console. Copy `widgets/example/connector.d.ts` beside
your connector for the exact API, and see [package-format.md](package-format.md#connectors) for every limit.

**Live video** is a `video` node. Declare the camera's stream in `streams` (with the `stream` permission) or a clip pattern in
`media` (with the `media` permission), and the app's server relays it with the connection's credential.

Then test it in the app, with nothing installed or uploaded:

1. Open **Marketplace › Developer** in the studio.
2. **Choose folder…** (or paste the folder's path and **Load**). The app runs the same check Themely runs (`sidegrid-package`) and
   lists any problem under the folder.
3. **Add to screen** for a widget; a theme is on the **Theme** page under **Yours** (Local folder (testing)): apply it. Then edit
   the files: each save shows on screen within a few seconds.
4. **Stop testing** when you're done. The folder stays as it is.

A folder loaded this way runs unsigned, since it's yours. Once you sign it, a later edit makes it **Changed since signed** and it
stops running: sign it again, or delete `package.minisig` while you work. The same route is available to scripts:
`POST /api/packages/unpacked` with `{ "path": "<folder>" }` and the header `X-Dashboard-Package: 1`, from this computer only. To stop,
`DELETE /api/packages/<id>?origin=unpacked&manifestSha256=<hash>` with the `manifestSha256` that `GET /api/packages` lists for it (`none` when it
lists none): an edit since then answers 409, so read the list again.

## 3. Sign, check and pack

From the InfoPanel.Studio checkout. Build the checker once with `cargo build -p sidegrid-package` in `src-tauri`; it's then at
`src-tauri/target/debug/sidegrid-package`.

```
node tools/packages/sign.mjs <folder> --key <publisher>.key [--password-env MINISIGN_PASSWORD]   # writes package.minisig
sidegrid-package check <folder> --json                                                               # what Themely will see
sidegrid-package pack <folder> --out <publisher>-<name>-<version>.zip
```

`check --json` reports `passed`, any `issues`, the `id`, `version`, `grants` (what the install sheet will list) and
`signatures.publisher`, which must be your key's id. `pack` prints the ZIP's `sha256`. Sign last: any change to a file after
signing breaks the signature.

## 4. Submit

From the app: **Marketplace › Developer**, on your folder, **Package for Themely…** checks it again, says whether it is signed,
saves the ZIP and opens Themely's page to submit it. Or by hand:

Either upload the ZIP in the author dashboard, or use the API with a **publish token** (`thm_pub_…`, from **Author settings ›
Packages › API tokens**; it's shown once, and can only submit packages):

```
curl -H "Authorization: Bearer $THEMELY_TOKEN" -F file=@<publisher>-<name>-<version>.zip https://themely.dev/api/v1/submissions
```

The answer is `202` with the submission and a `statusUrl`. Poll that with the same header to follow it. Themely runs the same
`sidegrid-package check`, verifies `package.minisig` against your registered keys and, for a theme, runs its content check and a
virus scan in the background.

Keep the token out of shell history (`read -rs THEMELY_TOKEN && export THEMELY_TOKEN`), and revoke it when you're done testing.

## 5. Review and publish

1. A first version waits for review. Approving it in the moderation queue makes Themely countersign it `reviewed`.
2. Publish the product.
3. Themely's catalog is rebuilt after each publish, approval, review upgrade and pull; a product's publish is picked up within the
   hour.

From then on the package is in the app's **Marketplace**: anyone can install it, after a sheet that lists its grants. A paid
package needs the user to sign in to Themely in the app, and to have bought it.

## 6. Updates

Raise `version` (Themely refuses one that isn't higher than every version it holds: `version_rejected`), sign, check, pack and
submit again. Once it's in the catalog:

- An update that **adds no grant** installs itself in every app that has automatic updates on (the default): a couple of minutes
  after start, then every six hours.
- An update that **adds a grant** (a new sensor prefix, a permission, web access…) waits until the user approves it. Ask only
  for what you need.

If you ship something broken, Themely can **pull** a version: every app turns it off, says why, and keeps it off without a
network.

## 7. When something is refused

| Code | Why | What to do |
| --- | --- | --- |
| `namespace_denied` | The id's publisher isn't yours | Use your claimed publisher name in the id |
| `bad_signature` | `package.minisig` doesn't verify with a registered key | Add and prove the key first; sign after the last change |
| `version_rejected` | The version isn't higher than every one on record | Raise `version`, then sign and pack again |
| `invalid_package` / `id_mismatch` | The checker refused it | Run `sidegrid-package check --json` and fix what it lists |
| `too_large` | Over 8 MiB | Shrink the assets |
| `rate_limited` | 20 submissions an hour per user | Wait (`Retry-After`) |

In the app, a package whose versions all need a newer app shows **Needs a newer app**: lower `minAppVersion` if your package
doesn't need it.
