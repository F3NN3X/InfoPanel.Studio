# Dashledge audit: what to adopt, what to keep

Compared on 2026-11-30: Dashledge v0.20.0 (`0041108`), its official plugins (`cbe7823`) and registry (`fe20466`), from the
reference the owner gathered, against InfoPanel Studio's widget and theme packages as of `bc683b08`
([plugin-packages.md](plugin-packages.md)). Dashledge is the model our design follows, with one deliberate difference: its
views run in sandboxed iframes, ours in a QuickJS guest whose output our own components draw.

## Adopt: things Dashledge does better

| # | What | Dashledge | Ours now | Why it matters |
| --- | --- | --- | --- | --- |
| 1 | **Connector runtime** | A long-lived program per connection: async `fetch` (promises), `setTimeout`/`setInterval`, `WebSocket`, `onCommand` handlers that return a value, `emit` whenever it likes, `console` shown in a Connector log | A fresh runtime per poll: synchronous `ctx.fetch`, `poll`/`commands`, no timers or sockets, state only through storage | Every ported connector is written for theirs; live data (WebSockets) and paging need it. Ours can't run them |
| 2 | **Self-signed servers** | The connection saves the server's CA certificate; TLS stays on, trusting that CA for that origin only | "Accept this server's own certificate" turns certificate checks off for the connection | Pinning the saved certificate is strictly safer than not checking |
| 3 | **Sign-in back-off** | A refused sign-in waits 15 s before the next try | Signs in again on every poll | Ours can lock an account after a wrong password |
| 4 | **Scrubbing** | Blanks an echoed credential in text, headers, binary bodies, socket frames and images | Text bodies only | Headers and socket frames can echo a key too |
| 5 | **Answer size** | 8 MiB per reply | 1 MiB | ESPN's scoreboard JSON is 1-2 MB: Scorebug can't work under ours |
| 6 | **Connections per placement** | `sources.max` up to 20 | up to 4 | Dashboards of many servers |
| 7 | **Server's own name** | `displayName` reads a field from the server (Unraid's name, Proxmox's cluster) | the connection's name only | |
| 8 | **Dynamic setting choices** | The view offers choices it read from the server (`settings.offer`: cameras, channels, teams) | fixed options only | Frigate, Dispatcharr and Scorebug pick from what the server has |
| 9 | **`names` setting** | The user labels each option of an earlier choice | none | |
| 10 | **Media and streams** | `media` (a file as a URL for `<video>`), `stream` (a WebSocket or HTTP stream relayed by the host), Media Source playback | none: no video node, no relay | Frigate's live cameras, Dispatcharr's live TV, Scorebug's highlights |
| 11 | **Image cache** | 64 MiB / 10 min in memory, `keepUntil` up to 8 days on disk, `fresh` for cameras | the browser's own cache, 5 min | Posters across restarts; camera snapshots that must not be cached |
| 12 | **Per-placement colours** | `colors: { primary, accent }` per placement, for views that follow the theme | themes and Looks only | Two placements of one widget told apart |
| 13 | **Plugin test harness** | `tests/harness.mjs` runs a connector against recorded replies, with a movable clock | stand-ins written per Rust test | Each ported plugin needs tests that run without the real server |
| 14 | **Connector log** | Shown on the widget's page | the guest's console only | A connector's errors are invisible today |
| 15 | **Viewport** | `native` or `reference` (a 1920 × 540 canvas scaled) | the zone's own size | A view designed for one size scales to any |
| 16 | **Auth shortcuts** | `pve-token`, `emby-token` | expressible as `{header, format}` | No change needed, only examples |

## Keep: where ours is stronger or a deliberate choice

- **No iframes** (decision 3): themes, Looks and treatments apply to every package view, and a page of 48 placements costs a
  fraction of 48 frames. This is the one choice that makes "full parity of look" a port, not a copy: each view is rewritten as
  our tree plus scoped CSS and markup.
- **Trust**: a signed catalog with Themely's countersignature and review levels, publisher signatures on every package, pulled
  versions and a revoke list. Dashledge signs its catalog and checks each ZIP's SHA-256; it has no publisher signatures.
- **Secrets**: DPAPI for the Windows account. Dashledge's is AES-256-GCM with the key in the macOS Keychain: equivalent.
- **One validator** for both kinds, built-ins included (`ips-package`); Dashledge's is the same idea.
- **Grants and updates**: the same model (an update that adds a grant waits).

## Not portable as they are

- **Collectors** (Dashledge's bundled tier: Node with the whole Mac): none of ours may run with the machine's rights. Comfy, Emby,
  Proxmox, Unraid and Weather read servers over HTTP and port as connectors. Parallels (Parallels Desktop), Reminders (Apple
  Reminders) and oMLX (Apple MLX) are macOS-only; Ember and AI Plan Monitor read local files on the machine they run on.
- **`mac.metrics`, `speech`, `snmp`**: macOS APIs and an SNMP client; ours has the app's own sensors instead of `mac.metrics`.
