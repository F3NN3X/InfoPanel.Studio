#!/usr/bin/env node
// Screenshots of a whole screen under theme packages: every page of a stored screen (a config or screen file), drawn by the kiosk on a
// scratch server, once per theme. For the theming checks (docs/theming.md): the before and after of a change to how Looks apply.
//   node tools/theming/screen-shots.mjs --config <file.json> --themes <theme folder>,… [--plugins <infopanel-plugins checkout>]
//                                       [--pages 1,7] [--out dir] [--label name] [--dist dist]
// 1. The scratch server (tools/perf/scratch.mjs): this checkout's web build (--dist, default dist/; run `npm run build` first), the debug
//    sidegrid-server, the fake Data API for the sensors. Nothing of yours is touched.
// 2. Each scripted widget the screen places (`plugin.<publisher>.<name>`) installed unpacked from --plugins (plugins/<name>), with a
//    connection to a stand-in that answers from that checkout's recordings (tests/<name>/, as its scripts/render.mjs does). Without
//    --plugins, those zones draw their "not installed" state.
// 3. Each theme folder installed unpacked; the screen is posted once per theme, every Look id it names (its screen's and its pages')
//    replaced by that theme's. Its own colours stay as stored (the owner's file is the fixture).
// 4. Each page in Playwright at the screen's size: <out>/<label>/<theme>/<NN>-<page>.png, and <out>/<label>/report.json with the
//    cards each page drew (their material, tone and contrast) for comparing runs.
import { createServer } from "node:http";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { startScratch } from "../perf/scratch.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function args(argv) {
  const o = { config: null, themes: [], pages: null, plugins: null, out: path.join(ROOT, ".cache", "theming-shots"), label: "now", dist: path.join(ROOT, "dist") };
  for (let i = 0; i < argv.length; i++) {
    const [k, v] = [argv[i], argv[i + 1]];
    if (k === "--config") o.config = path.resolve(v);
    else if (k === "--themes") o.themes = v.split(",").filter(Boolean).map((t) => path.resolve(t));
    else if (k === "--plugins") o.plugins = path.resolve(v);
    else if (k === "--pages") o.pages = v.split(",").map(Number);
    else if (k === "--out") o.out = path.resolve(v);
    else if (k === "--label") o.label = v;
    else if (k === "--dist") o.dist = path.resolve(v);
    else throw new Error(`unknown argument ${k}`);
    i++;
  }
  if (!o.config || o.themes.length === 0) throw new Error("--config and --themes are needed");
  return o;
}

/** A stand-in for one plugin's server, answering from its recordings (the same rules as infopanel-plugins' scripts/render.mjs). */
async function standIn(recordings) {
  const routesFile = path.join(recordings, "routes.json");
  const routes = existsSync(routesFile) ? JSON.parse(readFileSync(routesFile, "utf8")) : {};
  const recordedAt = routes.$now ? Date.parse(routes.$now) : NaN;
  const shift = Number.isFinite(recordedAt) ? Date.now() - recordedAt : 0;
  const ISO = /\b(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?)(Z|[+-]\d\d:\d\d)/g;
  const keys = (k) => (Array.isArray(routes[k]) ? routes[k].filter((x) => /^\w+$/.test(x)) : []);
  const EPOCH = new RegExp(`"(${keys("$epoch").join("|") || "\\b\\B"})"\\s*:\\s*(\\d{9,11}(?:\\.\\d+)?)`, "g");
  const EPOCH_MS = new RegExp(`"(${keys("$epochMs").join("|") || "\\b\\B"})"\\s*:\\s*(\\d{12,14})`, "g");
  const tokens = Object.entries(routes.$tokens ?? {}).sort((a, b) => b[0].length - a[0].length);
  const fresh = (text) => {
    for (const [token, offset] of tokens) text = text.replaceAll(token, new Date(Date.now() + Number(offset)).toISOString());
    if (!shift) return text;
    text = text.replace(EPOCH, (_, key, n) => `"${key}": ${Math.round((Number(n) + shift / 1000) * 1000) / 1000}`);
    text = text.replace(EPOCH_MS, (_, key, n) => `"${key}": ${Math.round(Number(n) + shift)}`);
    return text.replace(ISO, (all, t, zone) => {
      const at = Date.parse(t + zone);
      return Number.isFinite(at) ? new Date(at + shift).toISOString() : all;
    });
  };
  const TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", svg: "image/svg+xml", webp: "image/webp", gif: "image/gif" };
  const globs = Object.keys(routes).filter((k) => k.includes("*")).map((k) => [new RegExp(`^${k.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`), k]);
  const file = (name) => {
    const at = path.join(recordings, name);
    if (!existsSync(at) || !statSync(at).isFile()) return null;
    return TYPES[name.split(".").pop()] ? readFileSync(at) : fresh(readFileSync(at, "utf8"));
  };
  const recordingFor = (method, p) => {
    const glob = globs.find(([re]) => re.test(`${method} ${p}`) || re.test(p));
    const entry = routes[`${method} ${p}`] ?? routes[p] ?? (glob && routes[glob[1]]);
    if (entry !== undefined) {
      if (typeof entry === "string") return { status: 200, body: file(entry), type: TYPES[entry.split(".").pop()] };
      return { status: entry.status ?? 200, body: entry.file ? file(entry.file) : (entry.text ?? JSON.stringify(entry.json ?? null)), headers: entry.headers };
    }
    const segs = p.split("/").filter(Boolean);
    for (let i = 0; i < segs.length; i++) {
      const body = file(`${segs.slice(i).join("-")}.json`);
      if (body !== null) return { status: 200, body };
    }
    return null;
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://stand-in");
    const p = url.pathname.replace(/^\/+/, "");
    let body = "";
    for await (const chunk of req) body += chunk;
    let rpc = null;
    try {
      rpc = req.method === "POST" && body ? JSON.parse(body).method : null;
    } catch {
      /* not JSON */
    }
    const hit = (typeof rpc === "string" && recordingFor(req.method, `${p} ${rpc}`)) || recordingFor(req.method, p + url.search) || recordingFor(req.method, p);
    if (!hit || hit.body === null) return void res.writeHead(404, { "content-type": "application/json" }).end('{"data":null}');
    res.writeHead(hit.status, { "content-type": hit.type ?? "application/json", ...(hit.headers ?? {}) }).end(hit.body);
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${server.address().port}`, routes, close: () => server.close() };
}

const opts = args(process.argv.slice(2));
const file = JSON.parse(readFileSync(opts.config, "utf8"));
const screen = file.profile ?? file.profiles?.[0];
if (!screen?.pages) throw new Error(`${opts.config} holds no screen`);
const out = path.join(opts.out, opts.label);
mkdirSync(out, { recursive: true });

const scratch = await startScratch({ env: { DASHBOARD_DIST: opts.dist } });
const base = scratch.base;
const WRITE = { "Content-Type": "application/json", "X-Dashboard-Package": "1" };
async function call(method, p, body, headers = WRITE) {
  const r = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${p}: HTTP ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const stands = [];
let browser;
const report = { config: path.basename(opts.config), label: opts.label, themes: {} };
try {
  // the scripted widgets the screen places, each installed with a connection to its stand-in
  const connections = {};
  const pluginIds = [...new Set(screen.pages.flatMap((pg) => pg.placements.map((z) => z.module)).filter((m) => /^plugin\.[\w-]+\.[\w-]+$/.test(m)))];
  for (const id of opts.plugins ? pluginIds : []) {
    const name = id.split(".").pop();
    const dir = path.join(opts.plugins, "plugins", name);
    if (!existsSync(path.join(dir, "widget.json"))) continue;
    const stand = await standIn(path.join(opts.plugins, "tests", name));
    stands.push(stand);
    let installed = dir;
    const manifest = JSON.parse(readFileSync(path.join(dir, "widget.json"), "utf8"));
    if (stand.routes.$auth === "none") {
      installed = mkdtempSync(path.join(tmpdir(), `shots-${name}-`));
      cpSync(dir, installed, { recursive: true });
      manifest.sources.auth = "none";
      manifest.sources.address = "path";
      for (const t of manifest.sources.types ?? []) t.auth = "none";
      writeFileSync(path.join(installed, "widget.json"), JSON.stringify(manifest, null, 2));
    }
    await call("POST", "/api/packages/unpacked", { path: installed });
    if (!manifest.sources || manifest.sources.protocol === "snmp") continue;
    const wanted = Array.isArray(stand.routes.$connections) && stand.routes.$connections.length ? stand.routes.$connections : [{ name: "Stand-in" }];
    const ids = [];
    for (const w of wanted) {
      const address = `${stand.url}/${String(w.path ?? "").replace(/^\/+|\/+$/g, "")}${w.path ? "/" : ""}`;
      const c = await call("POST", "/api/connections", { package: id, name: w.name ?? "Stand-in", address, username: w.username ?? "render@pve!render", credential: "any-key", ...(w.type ? { type: w.type } : {}) });
      ids.push(c.id);
    }
    connections[id] = ids.join(",");
  }
  // the screen once per theme, its Look ids that theme's
  const config = await call("GET", "/api/config", undefined, {});
  const looks = [...new Set([...JSON.stringify(screen).matchAll(/"lookId":"(theme\.[\w-]+\.[\w-]+)"/g)].map((m) => m[1]))];
  const runs = [];
  for (const folder of opts.themes) {
    const t = await call("POST", "/api/packages/unpacked", { path: folder });
    let json = JSON.stringify({ ...screen, id: `shots-${t.id.split(".").pop()}`, name: `Shots ${t.id}` });
    for (const look of looks) json = json.replaceAll(`"lookId":"${look}"`, `"lookId":"${t.id}"`);
    const copy = JSON.parse(json);
    for (const pg of copy.pages) for (const z of pg.placements) if (connections[z.module]) z.settings = { ...z.settings, connection: connections[z.module] };
    runs.push({ tag: t.id.split(".").pop(), id: copy.id, screen: copy });
  }
  await call("POST", "/api/config", { ...config, profiles: [...config.profiles, ...runs.map((r) => r.screen)], activeProfile: runs[0].id }, { "Content-Type": "application/json", "x-dashboard-config": "1" });

  // each connector's first readings before the pages open (its trends fill a little)
  await Promise.all(Object.entries(connections).map(([id, c]) => fetch(`${base}/api/sources/${encodeURIComponent(id)}?connection=${encodeURIComponent(c)}`).catch(() => {})));
  await new Promise((ok) => setTimeout(ok, 8000));
  browser = await chromium.launch();
  for (const run of runs) {
    mkdirSync(path.join(out, run.tag), { recursive: true });
    report.themes[run.tag] = [];
    for (const [i, pg] of run.screen.pages.entries()) {
      if (opts.pages && !opts.pages.includes(i + 1)) continue;
      const page = await browser.newPage({ viewport: { width: run.screen.width, height: run.screen.height }, timezoneId: "UTC", locale: "en-US" });
      await page.route("http://127.0.0.1:3921/**", (r) => r.abort("connectionrefused"));
      await page.goto(`${base}/?kiosk=1&profile=${run.id}&page=${encodeURIComponent(pg.id)}`, { waitUntil: "domcontentloaded" });
      await page.locator('[data-part="card"]').first().waitFor({ timeout: 20_000 }).catch(() => {});
      // the packs and the scripted widgets' first readings, then a quiet moment
      await page.waitForTimeout(4000);
      await page.evaluate(() => document.fonts.ready);
      const shot = path.join(out, run.tag, `${String(i + 1).padStart(2, "0")}-${pg.name.replace(/[^\w.-]+/g, "_")}.png`);
      await page.screenshot({ path: shot });
      const cards = await page.evaluate(() =>
        [...document.querySelectorAll('[data-part="card"]')].map((el) => {
          const cs = getComputedStyle(el);
          const v = (n) => cs.getPropertyValue(n).trim();
          // the contract's colours as the browser resolves them on the card, and their contrast (docs/theming.md)
          const probe = document.createElement("span");
          probe.style.cssText = "position:absolute;visibility:hidden;background:var(--w-card);color:var(--w-fg);border:1px solid var(--w-muted)";
          el.append(probe);
          const p = getComputedStyle(probe);
          const rgb = (s) => (s.match(/[\d.]+/g) ?? []).map(Number);
          const flat = (c, under) => (c.length > 3 && c[3] < 1 ? c.slice(0, 3).map((x, i) => x * c[3] + under[i] * (1 - c[3])) : c.slice(0, 3));
          const lum = (c) => { const [r, g, b] = c.map((x) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
          const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100; };
          const bg = flat(rgb(p.backgroundColor), [0, 0, 0]);
          const out = { module: el.closest("[data-zone-id]")?.getAttribute("data-zone-id") ?? "", mat: el.getAttribute("data-mat"), tone: el.getAttribute("data-tone"), look: el.getAttribute("data-look"), card: v("--w-card"), fg: v("--w-fg"), muted: v("--w-muted"), fgRatio: ratio(flat(rgb(p.color), bg), bg), mutedRatio: ratio(flat(rgb(p.borderTopColor), bg), bg) };
          probe.remove();
          return out;
        }),
      );
      report.themes[run.tag].push({ page: pg.name, shot: path.relative(out, shot), cards });
      await page.close();
    }
  }
} finally {
  writeFileSync(path.join(out, "report.json"), JSON.stringify(report, null, 1));
  await browser?.close();
  for (const s of stands) s.close();
  await scratch.stop();
}
console.log(`wrote ${out}`);
