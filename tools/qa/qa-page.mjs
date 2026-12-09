// The page harness the Widget QA tools share (overflow.mjs, adoption.mjs, report.mjs): the server, a page and its settle. Only the
// harness: each tool passes its own viewport, clock and image rule explicitly and keeps its own reading and output, so sharing this
// changes none of them.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startScratch } from "../perf/scratch.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** One transparent pixel: what an off-site image answers with. */
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

/**
 * A Vite dev server on this checkout: the QA page with no build and no ips-server (so no Rust toolchain), the source as it is now.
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

/** The page's URL for `params` (a URLSearchParams init), commas kept as written. */
export const qaUrl = (base, params) => `${base}/?widget-qa&${new URLSearchParams(params).toString().replace(/%2C/gi, ",")}`;

/** Waits for the page's tools (`needs`, the globals' names), then mounts every frame (`__qaMountAll`): whether the page settled. */
export async function mountAll(page, { needs = ["__qaMountAll"], timeout = 30_000 } = {}) {
  await page.waitForFunction((names) => names.every((n) => window[n]), needs, { timeout });
  return page.evaluate(() => window.__qaMountAll());
}
