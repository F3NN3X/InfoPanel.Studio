import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEV_IMAGES_ENDPOINT, EDGE_MAX, FOLDER_MAX_BYTES, FOLDER_WARN_BYTES, folderProblem, fromBase64, IMAGE_MAX_BYTES, imageProblem, IMAGES_ENDPOINT, pngSize, REFERENCES_MAX, referencesProblem, toBase64 } from "@/qa/capture/caps";
import { type ImagesRequest, type ImagesResponse, imagesHandler, qaImages } from "@/qa/capture/images-dev";
import { exportImages, importImages, putImage } from "@/qa/capture/images";
import caps from "../../fixtures/qa/image-caps.json";

// Widget QA's images (4.4, 4.6): the caps the app server holds too (ips-server qa_images.rs, the same fixture), the page's store client,
// and the dev server's writer, which keeps them in the repo's git-ignored folder and takes a write from the page only.

/** A PNG's signature and header, `width` × `height`, and `extra` bytes after it: enough for the checks, which read the header only. */
function png(width: number, height: number, extra = 16): Uint8Array {
  const out = new Uint8Array(33 + extra);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(out.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  out.fill(7, 33);
  return out;
}

describe("the image caps", () => {
  it("are the fixture's, which the app server holds too", () => {
    expect({ edge: EDGE_MAX, imageBytes: IMAGE_MAX_BYTES, referencesPerNote: REFERENCES_MAX, folderBytes: FOLDER_MAX_BYTES, folderWarnBytes: FOLDER_WARN_BYTES }).toEqual(caps);
  });

  it("take a PNG up to 1920 px on its long edge and 1 MB, and up to 4 references on a note", () => {
    expect(pngSize(png(634, 269))).toEqual({ width: 634, height: 269 });
    expect(imageProblem(png(634, 269))).toBeUndefined();
    expect(imageProblem(png(1, 1920))).toBeUndefined();
    expect(imageProblem(png(1921, 1))).toBe("the image is 1921x1 px, over 1920 px on its long edge");
    expect(imageProblem(new TextEncoder().encode("GIF89a, no PNG"))).toBe("the image is not a PNG");
    expect(imageProblem(png(10, 10, IMAGE_MAX_BYTES))).toMatch(/over 1048576$/);
    expect(referencesProblem(4)).toBeUndefined();
    expect(referencesProblem(5)).toBe("5 reference images, over 4 on a note");
  });

  it("warn from 40 MB and refuse past 50", () => {
    expect(folderProblem(FOLDER_WARN_BYTES)).toEqual({});
    expect(folderProblem(FOLDER_WARN_BYTES + 1).warning).toContain("40 MB of 50 MB");
    expect(folderProblem(FOLDER_MAX_BYTES + 1).refused).toContain("over 50 MB");
  });

  it("carry bytes as base64 and back", () => {
    const bytes = png(3, 4, 70_000);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
  });
});

describe("the page's image store", () => {
  it("posts a PNG with the notes' header to the server, or under dev to the Vite writer, and refuses one over a cap first", async () => {
    const stored = { hash: "a".repeat(64), bytes: 49, width: 2, height: 2 };
    const get = vi.fn(async () => new Response(JSON.stringify(stored)));
    expect(await putImage(png(2, 2), { dev: false, fetch: get })).toEqual(stored);
    expect(get).toHaveBeenLastCalledWith(IMAGES_ENDPOINT, expect.objectContaining({ method: "POST", headers: expect.objectContaining({ "X-QA-Notes": "1" }) }));
    expect(JSON.parse((get.mock.lastCall as unknown as [string, RequestInit])[1].body as string)).toEqual({ png: toBase64(png(2, 2)) });
    await putImage(png(2, 2), { dev: true, fetch: get });
    expect(get).toHaveBeenLastCalledWith(DEV_IMAGES_ENDPOINT, expect.anything());
    await expect(putImage(png(2000, 2), { dev: false, fetch: get })).rejects.toThrow("over 1920 px");
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("exports the images by hash as base64, leaving out one the store lost, and imports them back by their names", async () => {
    const one = png(5, 5);
    const hash = createHash("sha256").update(one).digest("hex");
    const get = vi.fn(async (url: string | URL | Request) => (String(url).endsWith(hash) ? new Response(one as BlobPart) : new Response("images: no such image", { status: 404 })));
    expect(await exportImages([hash, hash, "b".repeat(64)], { dev: false, fetch: get })).toEqual({ [hash]: toBase64(one) });
    const put = vi.fn(async () => new Response(JSON.stringify({ hash, bytes: one.length, width: 5, height: 5 })));
    expect(await importImages({ [hash]: toBase64(one) }, { dev: false, fetch: put })).toEqual([hash]);
    await expect(importImages({ ["c".repeat(64)]: toBase64(one) }, { dev: false, fetch: put })).rejects.toThrow("is another image");
  });
});

describe("the dev server's image writer", () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(path.join(tmpdir(), "qa-images-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const page = { "x-qa-notes": "1", "content-type": "application/json", host: "localhost:5173", origin: "http://localhost:5173", "sec-fetch-site": "same-origin" };
  function request(body: unknown, over: { method?: string; url?: string; headers?: Record<string, string | undefined> } = {}): ImagesRequest {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return {
      method: over.method ?? "POST",
      url: over.url ?? "/",
      headers: { ...page, ...over.headers },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(text);
      },
    };
  }
  async function send(req: ImagesRequest) {
    const res = { statusCode: 0, body: "" as string | Buffer, headers: {} as Record<string, string> };
    const out: ImagesResponse = {
      get statusCode() {
        return res.statusCode;
      },
      set statusCode(v) {
        res.statusCode = v;
      },
      setHeader: (name, value) => (res.headers[name.toLowerCase()] = value),
      end: (body) => (res.body = body ?? ""),
    };
    await imagesHandler(dir)(req, out);
    return res;
  }

  it("keeps a PNG once by its hash and serves it back", async () => {
    const one = png(40, 30);
    const res = await send(request({ png: toBase64(one) }));
    expect(res.statusCode).toBe(200);
    const hash = createHash("sha256").update(one).digest("hex");
    expect(JSON.parse(String(res.body))).toEqual({ hash, bytes: one.length, width: 40, height: 30 });
    expect(readdirSync(dir)).toEqual([`${hash}.png`]);
    expect((await send(request({ png: toBase64(one) }))).statusCode).toBe(200);
    expect(readdirSync(dir)).toEqual([`${hash}.png`]);
    const back = await send(request("", { method: "GET", url: `/${hash}`, headers: { origin: undefined, "sec-fetch-site": undefined } }));
    expect([back.statusCode, back.headers["content-type"]]).toEqual([200, "image/png"]);
    expect(new Uint8Array(back.body as Buffer)).toEqual(one);
    expect((await send(request("", { method: "GET", url: "/..%2Fnotes", headers: { origin: undefined } }))).statusCode).toBe(404);
  });

  it("takes a write from this dev server's page only, as JSON, and an image within the caps", async () => {
    const body = { png: toBase64(png(4, 4)) };
    const cases: [ImagesRequest, number][] = [
      [request(body, { headers: { origin: undefined, "sec-fetch-site": undefined } }), 403],
      [request(body, { headers: { "sec-fetch-site": "none" } }), 403],
      [request(body, { headers: { origin: "http://localhost:3000" } }), 403],
      [request(body, { headers: { "sec-fetch-site": "cross-site" } }), 403],
      [request(body, { headers: { "x-qa-notes": undefined } }), 403],
      [request(body, { headers: { "content-type": "text/plain" } }), 415],
      [request(body, { method: "PUT" }), 405],
      [request({ png: 3 }), 400],
      [request({ png: toBase64(new TextEncoder().encode("GIF89a")) }), 400],
      [request({ png: toBase64(png(1921, 2)) }), 400],
      [request({ png: toBase64(png(2, 2, IMAGE_MAX_BYTES)) }), 413],
    ];
    for (const [req, status] of cases) expect((await send(req)).statusCode, JSON.stringify(req.headers)).toBe(status);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("warns as the folder nears 50 MB and refuses a new image past it", async () => {
    writeFileSync(path.join(dir, "filler.bin"), Buffer.alloc(FOLDER_WARN_BYTES + 1));
    expect(JSON.parse(String((await send(request({ png: toBase64(png(6, 6)) }))).body)).warning).toContain("of 50 MB");
    writeFileSync(path.join(dir, "filler.bin"), Buffer.alloc(FOLDER_MAX_BYTES));
    const res = await send(request({ png: toBase64(png(7, 7)) }));
    expect([res.statusCode, String(res.body)]).toEqual([507, expect.stringContaining("over 50 MB")]);
    expect(readFileSync(path.join(dir, "filler.bin")).length).toBe(FOLDER_MAX_BYTES);
  });

  it("is a dev-server plugin only: a build has no writer", () => {
    expect(qaImages(dir)).toMatchObject({ name: "qa-images", apply: "serve" });
  });
});
