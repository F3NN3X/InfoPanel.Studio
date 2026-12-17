import type { IncomingHttpHeaders } from "node:http";
import type { Browser } from "@playwright/test";
import type { Plugin } from "vite";
import { NOTES_HEADER } from "../engine/notes-file.ts";
import { type Peered, peerRefused } from "./dev-peer.ts";
import { type Overlay, overlayProblem } from "./overlay.ts";

/**
 * The dev server's capture: a frame of the Widget QA page as Playwright draws it, for `captureFrame` under `npm run dev` (the path
 * tools/qa/report.mjs takes for `--shots`). It loads the page's own address (`?qa…`, on this dev server only) in a headless Chromium at
 * the page's viewport and device pixel ratio, waits for its frames (`window.__qa2.ready`), and shoots the frame's box. It goes to the dev server's own address (the one Vite listens on), whatever the request says, and takes one capture at a time. It draws a second
 * copy of the page, so what the address does not carry is not in it, but for the frame's tweaks: the ask carries them (`tweaks`,
 * overlay.ts) and the copy draws them on the frame (`window.__qa2.tweak`) before the shot, so a tweak note gets its `after` picture here
 * too. Node only, `apply: "serve"`; the browser starts on the first capture and is kept for the next (one that fails to start is tried
 * again). One capture takes `SHOT_MS` at most, all its steps together.
 *
 * POST /__qa/shot  `{ search, frameKey, dpr, viewport: { w, h }, tweaks? }` → 200 `{ png, width, height }` (png: base64)
 */

export const SHOT_ENDPOINT = "/__qa/shot";
/** How long one capture may take, the browser's start included. */
export const SHOT_MS = 15_000;

export interface ShotAsk {
  search: string;
  frameKey: string;
  dpr: number;
  viewport: { w: number; h: number };
  /** The frame's tweaks, drawn on the copy before the shot (overlay.ts). */
  tweaks?: Overlay;
}

/** The largest ask, its tweaks included. */
const ASK_MAX = 64 * 1024;

/** What is wrong with a capture's ask; none: `undefined`. The page's own `?qa` address, a frame key, a sane viewport and DPR. */
export function shotProblem(ask: unknown): string | undefined {
  const a = ask as Partial<ShotAsk> | null;
  if (!a || typeof a !== "object") return "send { search, frameKey, dpr, viewport }";
  if (typeof a.search !== "string" || !/^\?qa(&|$)/.test(a.search) || a.search.length > 2000) return "search is the page's ?qa address";
  if (typeof a.frameKey !== "string" || !/^[\w.-]+@[\w.:-]+$/.test(a.frameKey)) return "frameKey is a frame's key (CodingAgents@4x6)";
  if (typeof a.dpr !== "number" || !(a.dpr >= 0.5 && a.dpr <= 4)) return "dpr is the page's devicePixelRatio";
  const v = a.viewport;
  if (!v || !Number.isInteger(v.w) || !Number.isInteger(v.h) || v.w < 320 || v.h < 240 || v.w > 7680 || v.h > 4320) return "viewport is the page's size in px";
  return a.tweaks === undefined ? undefined : overlayProblem(a.tweaks);
}

interface ShotRequest extends AsyncIterable<Buffer | string>, Peered {
  method?: string;
  headers: IncomingHttpHeaders;
}
interface ShotResponse {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  end(body?: string): unknown;
}

const send = (res: ShotResponse, status: number, body: string, type = "text/plain; charset=utf-8") => {
  res.statusCode = status;
  res.setHeader("Content-Type", type);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(body);
};

/** The selector of a frame's box on the page, as the page finds it (src/qa/page/tools.ts `frameBox`): a Sizes or Free frame's, or a screen zone's kiosk box. */
export const boxSelector = (frameKey: string): string => `[data-qa2-box="${frameKey}"], figure[data-qa-zone][data-qa2-frame="${frameKey}"] > [data-zone-id]`;

/** `make`'s value, made on the first ask and kept; a `make` that fails is tried again on the next ask, not kept. */
export function lazy<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => (made ??= make().catch((e: unknown) => {
    made = undefined;
    throw e;
  }));
}

const browser = lazy<Browser>(() => import("@playwright/test").then(({ chromium }) => chromium.launch()));

/** What a capture is: the PNG as base64 and its size in device px. */
export interface Shot {
  png: string;
  width: number;
  height: number;
}

/** Shoots `ask.frameKey` of the page at `base` + `ask.search`, all of it within `SHOT_MS`. */
async function shoot(base: string, ask: ShotAsk): Promise<Shot> {
  const deadline = Date.now() + SHOT_MS;
  const left = () => Math.max(500, deadline - Date.now());
  const context = await (await browser()).newContext({ viewport: { width: ask.viewport.w, height: ask.viewport.h }, deviceScaleFactor: ask.dpr });
  try {
    const page = await context.newPage();
    // the copy's stage is zoomed to 100 %: a frame is shot at its real px, not the zoom a canvas opens at (Surfaces and Screen open fitted)
    await page.addInitScript(() => window.localStorage.setItem("sidegrid.qa.zoom.v1", JSON.stringify({ sizes: 1, screen: 1, free: 1, surfaces: 1 })));
    await page.goto(`${base.replace(/\/$/, "")}/${ask.search}`, { timeout: left() });
    await page.waitForFunction(() => (window as unknown as { __qa2?: unknown }).__qa2, null, { timeout: left() });
    await page.evaluate((ms) => (window as unknown as { __qa2: { ready(ms: number): Promise<boolean> } }).__qa2.ready(ms), left());
    // the frame's tweaks, which the address does not carry, drawn as the page has them
    if (ask.tweaks?.length) {
      const problem = await page.evaluate(([key, tweaks]) => (window as unknown as { __qa2: { tweak(key: string, tweaks: Overlay): string | undefined } }).__qa2.tweak(key, tweaks), [ask.frameKey, ask.tweaks] as const);
      if (problem) throw new Error(problem);
    }
    const box = page.locator(boxSelector(ask.frameKey)).first();
    await box.scrollIntoViewIfNeeded({ timeout: left() });
    const png = await box.screenshot({ animations: "disabled", timeout: left() });
    // its size in device px, from the PNG's header
    return { png: png.toString("base64"), width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
  } finally {
    await context.close();
  }
}

/** What a handler needs: where the dev server's own page is (the address Vite listens on, never one a request names), and how to shoot. */
export interface ShotDeps {
  base(): string | undefined;
  shoot(base: string, ask: ShotAsk): Promise<Shot>;
}

/**
 * Handles one capture: a POST from a peer on this machine, from this dev server's own page (`Sec-Fetch-Site: same-origin`, its Origin the
 * request's Host). One at a time: a second while one is under way is refused (429), so contexts do not pile up.
 */
export function shotHandler({ base, shoot }: ShotDeps) {
  let busy = false;
  return async (req: ShotRequest, res: ShotResponse): Promise<void> => {
    const peer = peerRefused(req, "shot");
    if (peer) return send(res, ...peer);
    if (req.method !== "POST") return send(res, 405, "shot: POST a frame to capture");
    const origin = req.headers.origin;
    if (req.headers[NOTES_HEADER.toLowerCase()] !== "1" || req.headers["sec-fetch-site"] !== "same-origin" || !origin || origin !== `http://${req.headers.host}`) {
      return send(res, 403, "shot: a capture is asked for by the Widget QA page");
    }
    let body = "";
    for await (const chunk of req) {
      body += chunk.toString();
      if (body.length > ASK_MAX) return send(res, 413, "shot: the ask is too large");
    }
    let ask: unknown;
    try {
      ask = JSON.parse(body);
    } catch {
      return send(res, 400, "shot: the ask is not JSON");
    }
    const problem = shotProblem(ask);
    if (problem) return send(res, 400, `shot: ${problem}`);
    const at = base();
    if (!at) return send(res, 503, "shot: the dev server does not know its own address yet");
    if (busy) return send(res, 429, "shot: a capture is under way; one at a time");
    busy = true;
    try {
      send(res, 200, JSON.stringify(await shoot(at, ask as ShotAsk)), "application/json; charset=utf-8");
    } finally {
      busy = false;
    }
  };
}

/** The Vite plugin: the capture at `/__qa/shot` on the dev server only; its browser closes with the server. */
export function qaShot(): Plugin {
  return {
    name: "qa-shot",
    apply: "serve",
    configureServer(server) {
      server.httpServer?.on("close", () => void browser().then((b) => b.close()).catch(() => undefined));
      const handle = shotHandler({ base: () => server.resolvedUrls?.local[0], shoot });
      server.middlewares.use(SHOT_ENDPOINT, (req, res) => void handle(req, res).catch((e: Error) => send(res, 500, `shot: ${e.message}`)));
    },
  };
}
