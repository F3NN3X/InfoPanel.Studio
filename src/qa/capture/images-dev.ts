import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import path from "node:path";
import type { Plugin } from "vite";
import { NOTES_HEADER } from "../engine/notes-file.ts";
import { DEV_IMAGES_ENDPOINT, folderProblem, IMAGE_MAX_BYTES, imageProblem, isImageHash, pngSize } from "./caps.ts";

/**
 * The dev server's image store: Widget QA's images under `npm run dev`, as the app server keeps them in its data folder (ips-server
 * qa_images.rs), with the same caps (caps.ts) and the same rule that a write comes from the page. Node only, loaded by vite.config.ts and
 * never by the app (`apply: "serve"`). It writes `<hash>.png` files in `IMAGES_DIR`, which Git ignores, and no other file.
 *
 * POST /__qa/images         `{ png }` (base64) → 200 `{ hash, bytes, width, height, warning? }`
 * GET  /__qa/images/<hash>  → 200 the PNG
 */

export const IMAGES_DIR = "src/qa/data/images";
/** One image as base64 and the JSON around it. */
const MAX_BODY = Math.ceil(IMAGE_MAX_BYTES / 3) * 4 + 1024;

export interface ImagesRequest extends AsyncIterable<Buffer | string> {
  method?: string;
  url?: string;
  headers: IncomingHttpHeaders;
}
export interface ImagesResponse {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  end(body?: string | Buffer): unknown;
}

const send = (res: ImagesResponse, status: number, body: string | Buffer, type = "text/plain; charset=utf-8") => {
  res.statusCode = status;
  res.setHeader("Content-Type", type);
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
};

/**
 * Why a request may not go on; allowed: `undefined`. Every one carries the notes' header; a write is JSON from this dev server's own page
 * (`Sec-Fetch-Site: same-origin` and an Origin that is the request's Host), which a plain HTTP client does not send.
 */
function refused(req: ImagesRequest): [number, string] | undefined {
  if (req.method !== "GET" && req.method !== "POST") return [405, "images: GET an image or POST one"];
  if (req.headers[NOTES_HEADER.toLowerCase()] !== "1") return [403, `images: a request carries ${NOTES_HEADER}: 1`];
  const site = req.headers["sec-fetch-site"];
  if (site && site !== "same-origin" && site !== "none") return [403, "images: a cross-site request"];
  if (req.method === "GET") return undefined;
  const origin = req.headers.origin;
  if (site !== "same-origin" || !origin || origin.replace(/^http:\/\//, "") !== req.headers.host) return [403, "images: an image comes from the Widget QA page"];
  if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) return [415, "images: send application/json"];
  return undefined;
}

async function bodyOf(req: ImagesRequest): Promise<string | undefined> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const b = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    size += b.length;
    if (size > MAX_BODY) return undefined;
    chunks.push(b);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const folderBytes = (dir: string): number => (existsSync(dir) ? readdirSync(dir).reduce((sum, f) => sum + statSync(path.join(dir, f)).size, 0) : 0);

/** Handles one request to the store in `dir`; `url` is the part after the endpoint (`/<hash>`, or nothing for a write). */
export function imagesHandler(dir: string) {
  return async (req: ImagesRequest, res: ImagesResponse): Promise<void> => {
    const no = refused(req);
    if (no) return send(res, ...no);
    const name = (req.url ?? "").replace(/^\/+/, "").replace(/\?.*$/, "");
    if (req.method === "GET") {
      const file = path.join(dir, `${name}.png`);
      if (!isImageHash(name) || !existsSync(file)) return send(res, 404, "images: no such image");
      return send(res, 200, readFileSync(file), "image/png");
    }
    if (name) return send(res, 405, `images: POST an image to ${DEV_IMAGES_ENDPOINT}`);
    const body = await bodyOf(req);
    if (body === undefined) return send(res, 413, "images: the image is too large");
    let png: Buffer;
    try {
      const data = (JSON.parse(body) as { png?: unknown }).png;
      if (typeof data !== "string") throw new Error();
      png = Buffer.from(data, "base64");
    } catch {
      return send(res, 400, "images: send { png } (base64)");
    }
    const problem = imageProblem(png);
    if (problem) return send(res, png.length > IMAGE_MAX_BYTES ? 413 : 400, `images: ${problem}`);
    const hash = createHash("sha256").update(png).digest("hex");
    const file = path.join(dir, `${hash}.png`);
    const kept = existsSync(file);
    const folder = folderProblem(folderBytes(dir) + (kept ? 0 : png.length));
    if (folder.refused && !kept) return send(res, 507, `images: ${folder.refused}`);
    if (!kept) {
      mkdirSync(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, png);
      renameSync(tmp, file);
    }
    const { width, height } = pngSize(png)!;
    const warning = folder.warning ?? folder.refused;
    send(res, 200, JSON.stringify({ hash, bytes: png.length, width, height, ...(warning ? { warning } : {}) }), "application/json; charset=utf-8");
  };
}

/** The Vite plugin: the store at `/__qa/images` on the dev server only. */
export function qaImages(root: string): Plugin {
  return {
    name: "qa-images",
    apply: "serve",
    configureServer(server) {
      const handle = imagesHandler(path.resolve(root, IMAGES_DIR));
      server.middlewares.use(DEV_IMAGES_ENDPOINT, (req, res) => void handle(req, res).catch((e: Error) => send(res, 500, `images: ${e.message}`)));
    },
  };
}
