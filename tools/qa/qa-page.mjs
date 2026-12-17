// The page harness the Widget QA tools share (overflow.mjs, adoption.mjs, report.mjs and the shot and audit tools): the server, a
// page, its settle and a walk over its widgets on `?qa` (`window.__qa2`, src/qa/page/api.ts). Only the harness: each tool passes its own
// viewport, clock and image rule explicitly and keeps its own reading and output, so sharing this changes none of them.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startScratch } from "../perf/scratch.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** One transparent pixel: what an off-site image answers with. */
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

/**
 * A Vite dev server on this checkout: the QA page with no build and no sidegrid-server (so no Rust toolchain), the source as it is now.
 * The page draws from its fixtures and demo streams as on a scratch server; what needs the server (widget packages, recipes, the
 * notes file's writes, `data=live`) is not there: its routes answer 404 here instead of going through the dev proxy to a server on
 * this machine (the app on 127.0.0.1:3922 is the person's own, with their data). Started through Vite's API, in this process: the
 * CLI refuses a second dev server on the same folder (its command lock), and one may be running for the person at work. Stops with
 * the returned `stop`.
 */
export async function startVite() {
  process.env.VITE_CONFIG_NATIVE_IGNORE_WARNING ??= "true";
  const { createLogger, createServer } = await import("vite");
  const logger = createLogger("warn");
  const noServer = {
    name: "qa-no-server",
    // before the dev proxy: a server route answers 404, so nothing reaches a real server
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!/^\/(api|events)\//.test(req.url ?? "")) return next();
        res.statusCode = 404;
        res.end();
      });
    },
  };
  const server = await createServer({ root: ROOT, configFile: path.join(ROOT, "vite.config.ts"), customLogger: logger, clearScreen: false, plugins: [noServer], server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false, open: false } });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string") {
    await server.close();
    throw new Error("vite did not report the port it listens on");
  }
  return { base: `http://127.0.0.1:${address.port}`, stop: () => void server.close() };
}

/**
 * A scratch server with the debug page on (DASHBOARD_DEBUG=1, fixture data), `url`: a page already served (Vite dev, the app's debug
 * server), or `vite`: a Vite dev server started here (`startVite`).
 */
export async function startQa({ url, vite } = {}) {
  if (url) return { base: url.replace(/\/$/, ""), stop() {} };
  if (vite) return startVite();
  const scratch = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
  // the page reads its notes from the server's store (qa-notes.json in the data folder): the scratch one holds the repo's as they are now
  fs.copyFileSync(path.join(ROOT, "src/qa/data/notes.json"), path.join(scratch.dataDir, "qa-notes.json"));
  return { base: scratch.base, stop: () => scratch.stop() };
}

/**
 * A page in UTC and en-US at `viewport`. `clock`: a fixed time (reset times and clocks on the fixtures are "now plus", so text
 * would differ per run). `stubImages`: an off-site image answers with a pixel, on every machine (the fixtures' art lives on other
 * hosts: a Steam logo on localhost:39482, loaded or not, changes a widget's text).
 */
export async function openQaPage(browser, { base, viewport, clock, stubImages = false }) {
  const page = await browser.newPage({ viewport, timezoneId: "UTC", locale: "en-US" });
  if (clock) await page.clock.setFixedTime(new Date(clock));
  if (stubImages)
    await page.route("**/*", (route) => {
      const request = route.request();
      if (request.resourceType() !== "image" || request.url().startsWith(base)) return route.fallback();
      return route.fulfill({ contentType: "image/png", body: PIXEL });
    });
  return page;
}

/**
 * The Panel the tools and specs pin: cells of 110 px with a gap of 8, the old page's square default, so a span draws the size it drew
 * there (2x2 is 228x228). 12x8 cells and no padding; a span is planned on the cell whatever the grid (a 4x4 needs no 4x4 grid).
 */
export const QA_PANEL = "1408x936/12x8/8,0";

/** The Panel with square cells of `cell` px and a gap of `gap` (the old page's `cell=` and `gap=`): 12x8 of them, no padding. */
export const cellPanel = (cell, gap = 8) => `${12 * cell + 11 * gap}x${8 * cell + 7 * gap}/12x8/${gap},0`;

/** The page's URL for `params` (a URLSearchParams init), commas, slashes and @ kept as written. */
export const qaUrl = (base, params) => `${base}/?qa&${new URLSearchParams(params).toString().replace(/%2C/gi, ",").replace(/%2F/gi, "/").replace(/%40/g, "@")}`;

/** Waits for the page's tools (`window.__qa2`), then for every frame drawn now to settle and be checked: whether it did. */
export async function qaReady(page, { timeout = 30_000 } = {}) {
  await page.waitForFunction(() => window.__qa2, null, { timeout });
  return page.evaluate((ms) => window.__qa2.ready(ms), timeout);
}

/** Opens every collapsed group of the widget list, so each widget's row is drawn. */
export async function expandGroups(page) {
  const closed = page.locator('[data-qa2-list] button[aria-expanded="false"]');
  while (await closed.count()) await closed.first().click();
}

/** The widgets the page lists (`module=` lists only those), without the app's surfaces' entry unless `surfaces`. */
export async function listedWidgets(page, { surfaces = false } = {}) {
  await expandGroups(page);
  return page.$$eval("[data-qa2-widget]", (rows, keep) => rows.map((r) => r.getAttribute("data-qa2-widget") ?? "").filter((id) => id && (keep || id !== "AppSurfaces")), surfaces);
}

/** Puts `widget` on the stage (Sizes, or the Surfaces canvas for `AppSurfaces`) and waits for its frames: whether they settled. */
export async function showWidget(page, widget, { timeout = 30_000 } = {}) {
  await page.evaluate((w) => window.__qa2.set({ w }), widget);
  return page.evaluate((ms) => window.__qa2.ready(ms), timeout);
}

/**
 * A widget's views (`__qa2.views`: a widget with two or more), each drawn alone: the page loads on the widget at the view's span with its
 * settings over `params.settings`, and `read(view, settled)` runs once its frame is checked. `rename` gives a view's frame its report key:
 * the stage keys it `<widget>@<span>`, the reports `<widget>@view:<id>`. Leaves the page on the last view: walk the widgets first.
 */
export async function eachView(page, base, params, widget, read, { timeout = 30_000 } = {}) {
  const views = await page.evaluate((w) => window.__qa2.views(w), widget);
  const settings = params.settings ? JSON.parse(params.settings) : {};
  for (const view of views) {
    await page.goto(qaUrl(base, { ...params, w: widget, spans: view.span, settings: JSON.stringify({ ...settings, ...view.settings }) }), { timeout: 120_000 });
    await read(view, await qaReady(page, { timeout }));
  }
}

/** A view's frame key on the stage (`<widget>@<span>`) as the reports name it (`<widget>@view:<id>`). */
export const viewKey = (key, view) => key.replace(/@.*$/, `@view:${view.id}`);

/**
 * An overflow or bleed finding as the probe's issue (`{kind, selector, edges, dx, dy}`), from its fields; an overlap's `dx` is its area in
 * whole px² and its `dy` 0. Beside them, what a reader wants: the element by `part` (`header.value`; `unnamed` where it has none), the
 * finding's `text` ("9 px cut off at the bottom") and, if the notes accept it, `accepted`.
 */
export function issueOf(finding) {
  return {
    kind: finding.issue,
    selector: finding.evidence ?? "",
    edges: finding.edges ?? [],
    ...(finding.amounts ? { amounts: finding.amounts } : {}),
    dx: finding.dx ?? 0,
    dy: finding.dy ?? 0,
    ...(finding.part ? { part: finding.part } : {}),
    ...(finding.unnamed ? { unnamed: true } : {}),
    text: finding.title,
    ...(finding.accepted ? { accepted: true, ...(finding.reason ? { reason: finding.reason } : {}) } : {}),
  };
}

/** A flag finding as the theme check's flag (`{kind, prop, value, at}`): its detail is `<prop> <value>`. */
export function flagOf(finding) {
  const [prop, ...value] = (finding.detail ?? "").split(" ");
  return { kind: finding.flag, prop, value: value.join(" "), at: finding.evidence ?? "" };
}
