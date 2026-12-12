import type { IncomingHttpHeaders } from "node:http";
import type { Browser } from "@playwright/test";
import type { Plugin } from "vite";
import { NOTES_HEADER } from "../engine/notes-file.ts";

/**
 * The dev server's capture: a frame of the Widget QA page as Playwright draws it, for `captureFrame` under `npm run dev` (the path
 * tools/qa/report.mjs takes for `--shots`). It loads the page's own address (`?qa…`, on this dev server only) in a headless Chromium at
 * the page's viewport and device pixel ratio, waits for its frames (`window.__qa2.ready`), and shoots the frame's box. It draws a second
 * copy of the page, so what the address does not carry (a tweak, a picked element) is not in it. Node only, `apply: "serve"`; the
 * browser starts on the first capture and is kept for the next.
 *
 * POST /__qa/shot  `{ search, frameKey, dpr, viewport: { w, h } }` → 200 `{ png, width, height }` (png: base64)
 */

export const SHOT_ENDPOINT = "/__qa/shot";
/** How long one capture may take, the browser's start included. */
export const SHOT_MS = 15_000;

export interface ShotAsk {
  search: string;
  frameKey: string;
  dpr: number;
  viewport: { w: number; h: number };
}

/** What is wrong with a capture's ask; none: `undefined`. The page's own `?qa` address, a frame key, a sane viewport and DPR. */
export function shotProblem(ask: unknown): string | undefined {
  const a = ask as Partial<ShotAsk> | null;
  if (!a || typeof a !== "object") return "send { search, frameKey, dpr, viewport }";
  if (typeof a.search !== "string" || !/^\?qa(&|$)/.test(a.search) || a.search.length > 2000) return "search is the page's ?qa address";
  if (typeof a.frameKey !== "string" || !/^[\w.-]+@[\w.:-]+$/.test(a.frameKey)) return "frameKey is a frame's key (CodingAgents@4x6)";
  if (typeof a.dpr !== "number" || !(a.dpr >= 0.5 && a.dpr <= 4)) return "dpr is the page's devicePixelRatio";
  const v = a.viewport;
  if (!v || !Number.isInteger(v.w) || !Number.isInteger(v.h) || v.w < 320 || v.h < 240 || v.w > 7680 || v.h > 4320) return "viewport is the page's size in px";
  return undefined;
}

interface ShotRequest extends AsyncIterable<Buffer | string> {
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
  res.end(body);
};

let browser: Promise<Browser> | undefined;

/** Shoots `ask.frameKey` of the page at `origin` + `ask.search`. */
async function shoot(origin: string, ask: ShotAsk): Promise<{ png: string; width: number; height: number }> {
  browser ??= import("@playwright/test").then(({ chromium }) => chromium.launch());
  const context = await (await browser).newContext({ viewport: { width: ask.viewport.w, height: ask.viewport.h }, deviceScaleFactor: ask.dpr });
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/${ask.search}`);
    await page.waitForFunction(() => (window as unknown as { __qa2?: unknown }).__qa2, null, { timeout: SHOT_MS });
    await page.evaluate((ms) => (window as unknown as { __qa2: { ready(ms: number): Promise<boolean> } }).__qa2.ready(ms), SHOT_MS);
    const box = page.locator(`[data-qa2-box="${ask.frameKey}"]`).first();
    await box.scrollIntoViewIfNeeded({ timeout: SHOT_MS });
    const png = await box.screenshot({ animations: "disabled", timeout: SHOT_MS });
    const rect = await box.boundingBox();
    return { png: png.toString("base64"), width: Math.round((rect?.width ?? 0) * ask.dpr), height: Math.round((rect?.height ?? 0) * ask.dpr) };
  } finally {
    await context.close();
  }
}

/** Handles one capture: a POST from this dev server's own page (`Sec-Fetch-Site: same-origin`, its Origin the request's Host). */
async function handle(req: ShotRequest, res: ShotResponse): Promise<void> {
  if (req.method !== "POST") return send(res, 405, "shot: POST a frame to capture");
  const origin = req.headers.origin;
  if (req.headers[NOTES_HEADER.toLowerCase()] !== "1" || req.headers["sec-fetch-site"] !== "same-origin" || !origin || origin !== `http://${req.headers.host}`) {
    return send(res, 403, "shot: a capture is asked for by the Widget QA page");
  }
  let body = "";
  for await (const chunk of req) {
    body += chunk.toString();
    if (body.length > 4096) return send(res, 413, "shot: the ask is too large");
  }
  let ask: unknown;
  try {
    ask = JSON.parse(body);
  } catch {
    return send(res, 400, "shot: the ask is not JSON");
  }
  const problem = shotProblem(ask);
  if (problem) return send(res, 400, `shot: ${problem}`);
  const shot = await shoot(origin, ask as ShotAsk);
  send(res, 200, JSON.stringify(shot), "application/json; charset=utf-8");
}

/** The Vite plugin: the capture at `/__qa/shot` on the dev server only; its browser closes with the server. */
export function qaShot(): Plugin {
  return {
    name: "qa-shot",
    apply: "serve",
    configureServer(server) {
      server.httpServer?.on("close", () => void browser?.then((b) => b.close()).catch(() => undefined));
      server.middlewares.use(SHOT_ENDPOINT, (req, res) => void handle(req, res).catch((e: Error) => send(res, 500, `shot: ${e.message}`)));
    },
  };
}
