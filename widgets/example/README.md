# Example widget package

A scripted widget: a GPU's temperatures with a trend, a unit switch, an arc gauge on a canvas, a clock and a bit of markup. It
shows most of what a widget package can do. The format is [docs/package-format.md](../../docs/package-format.md), and the
design behind it is [docs/plugin-packages.md](../../docs/plugin-packages.md).

| File | What it is |
| --- | --- |
| `widget.json` | The manifest: id, size, the sensor prefixes it reads, its settings |
| `widget.js` | The widget: `widget.define({ init, update, view, on, every, tick })` |
| `widget.css` | Its own styles, scoped to its boxes by the app |
| `infopanel.d.ts` | The view's API (`widget.define`, `widget.act`, `widget.command`, `widget.offer`, the nodes), for editor help |
| `connector.d.ts` | A connector's API (`fetch`, `WebSocket`, timers, `connector.emit`, `connector.onCommand`, `connector.storage`), for a widget that adds one: copy it beside your `connector.js` and start it with `/// <reference path="./connector.d.ts" />` |
| `assets/icon.svg` | Its icon |

**Try it:**
1. Copy this folder and give `widget.json` your own `id`: `plugin.<your name>.<widget>`.
2. Check it: `sidegrid-package check <folder>` (build it with `cargo build -p sidegrid-package` in `src-tauri/`).
3. Load it unpacked with `POST /api/packages/unpacked { "path": "<folder>" }`. It's served from the folder, and placements reload
   when you save.
4. Place `plugin.<your name>.<widget>` on a screen.
