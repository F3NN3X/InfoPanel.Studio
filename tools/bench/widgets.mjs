#!/usr/bin/env node
// The scripted widget gate (docs/plugin-packages.md, Phase 4a): the widget bench (src/dev/widget-bench) in Chromium, the engine
// WebView2 runs, with N placements of the built-in CPU Monitor or of the scripted CPU widget, fed through the real sensor store.
// For each mode and count it reports the time to show every placement on a page switch (the kiosk remounts a page's zones),
// the browser's CPU while the readings stream at 1 and 10 Hz, and its memory (PSS, Linux).
//
//   VITE_WIDGET_BENCH=1 npx vite build --outDir <dir> && node tools/bench/widgets.mjs <dir> [--n 8,24,48] [--runs 3] [--json out.json]
//
// Linux only (it reads /proc for CPU and memory). Node built-ins and Playwright.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "@playwright/test";

const args = process.argv.slice(2);
const dist = args.find((a) => !a.startsWith("--") && !/^\d/.test(a));
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
if (!dist || !fs.existsSync(path.join(dist, "index.html"))) {
  console.error("usage: node tools/bench/widgets.mjs <built dist with VITE_WIDGET_BENCH=1> [--n 8,24,48] [--runs 3] [--json out.json]");
  process.exit(2);
}
const COUNTS = flag("--n", "8,24,48").split(",").map(Number);
const RUNS = Number(flag("--runs", "3"));
const MODES = flag("--modes", "builtin,scripted,builtin-bars").split(",");

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
const server = http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    let file = path.join(dist, decodeURIComponent(url.pathname));
    if (!file.startsWith(path.resolve(dist)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, "index.html");
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/events")) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  })
  .listen(0);
const port = await new Promise((r) => server.on("listening", () => r(server.address().port)));

/** The browser's processes: everything under this Node process but itself. */
function tree() {
  const kids = {};
  for (const p of fs.readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    try {
      const st = fs.readFileSync(`/proc/${p}/stat`, "utf8");
      const ppid = st.slice(st.lastIndexOf(")") + 2).split(" ")[1];
      (kids[ppid] ??= []).push(p);
    } catch {}
  }
  const out = [];
  const walk = (p) => {
    out.push(p);
    for (const k of kids[p] ?? []) walk(k);
  };
  walk(String(process.pid));
  return out.filter((p) => p !== String(process.pid));
}
const ticks = (pids) =>
  pids.reduce((t, p) => {
    try {
      const f = fs.readFileSync(`/proc/${p}/stat`, "utf8");
      const s = f.slice(f.lastIndexOf(")") + 2).split(" ");
      return t + Number(s[11]) + Number(s[12]);
    } catch {
      return t;
    }
  }, 0);
const pssMB = (pids) =>
  pids.reduce((k, p) => {
    try {
      const m = fs.readFileSync(`/proc/${p}/smaps_rollup`, "utf8").match(/^Pss:\s+(\d+)/m);
      return k + (m ? Number(m[1]) : 0);
    } catch {
      return k;
    }
  }, 0) / 1024;
const HZ_TICKS = 100;
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function cpuOver(page, seconds) {
  const c0 = ticks(tree());
  await page.waitForTimeout(seconds * 1000);
  return ((ticks(tree()) - c0) / HZ_TICKS / seconds) * 100;
}

async function one(mode, n) {
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const page = await browser.newPage({ viewport: { width: 2560, height: 720 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    const base = pssMB(tree());
    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:${port}/?widget-bench&mode=${mode}&n=${n}&hz=1`);
    await page.waitForFunction((n) => window.__bench && window.__bench.ready() >= n, n, { timeout: 30000 });
    const firstMs = Date.now() - t0;
    await page.waitForTimeout(1500);
    const switches = [];
    for (let i = 0; i < 5; i++) {
      switches.push(await page.evaluate(() => window.__bench.switchPage()));
      await page.waitForTimeout(300);
    }
    await page.waitForTimeout(1000);
    const cpu1 = await cpuOver(page, 8);
    const pss = pssMB(tree()) - base;
    const guest1 = mode === "scripted" ? median(await page.evaluate(() => window.__bench.guestMs())) : null;
    // 10 Hz: the fast audio rate, every reading moving (a reload at the new rate; the page switch above is warm-cache)
    await page.goto(`http://127.0.0.1:${port}/?widget-bench&mode=${mode}&n=${n}&hz=10`);
    await page.waitForFunction((n) => window.__bench && window.__bench.ready() >= n, n, { timeout: 30000 });
    await page.waitForTimeout(1500);
    const cpu10 = await cpuOver(page, 5);
    const guest10 = mode === "scripted" ? median(await page.evaluate(() => window.__bench.guestMs())) : null;
    return { firstMs, switchMs: median(switches), cpu1, cpu10, pss, guest1, guest10, errors };
  } finally {
    await browser.close();
  }
}

const rows = [];
for (const n of COUNTS) {
  for (const mode of MODES) {
    const runs = [];
    for (let r = 0; r < RUNS; r++) {
      process.stderr.write(`${mode} n=${n} run ${r + 1}/${RUNS}\n`);
      runs.push(await one(mode, n));
    }
    const m = (k) => median(runs.map((x) => x[k]).filter((v) => v !== null));
    rows.push({
      n,
      mode,
      firstMs: Math.round(m("firstMs")),
      switchMs: Number(m("switchMs").toFixed(1)),
      cpu1Pct: Number(m("cpu1").toFixed(1)),
      cpu10Pct: Number(m("cpu10").toFixed(1)),
      pssMB: Math.round(m("pss")),
      guest1Ms: mode === "scripted" ? Number(m("guest1").toFixed(2)) : "",
      guest10Ms: mode === "scripted" ? Number(m("guest10").toFixed(2)) : "",
      errors: runs.flatMap((x) => x.errors).length,
    });
  }
}
server.close();
console.table(rows);
const out = flag("--json");
if (out) fs.writeFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), counts: COUNTS, runs: RUNS, rows }, null, 2)}\n`);
