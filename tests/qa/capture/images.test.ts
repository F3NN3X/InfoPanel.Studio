import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEV_IMAGES_ENDPOINT, EDGE_MAX, FOLDER_MAX_BYTES, FOLDER_WARN_BYTES, folderProblem, fromBase64, hashesIn, IMAGE_MAX_BYTES, imageProblem, IMAGES_ENDPOINT, pngSize, pngWhole, REFERENCES_MAX, referencesProblem, toBase64 } from "@/qa/capture/caps";
import { type ImagesRequest, type ImagesResponse, imagesHandler, qaImages } from "@/qa/capture/images-dev";
import { exportImages, fitImage, importImages, putFitted, putImage } from "@/qa/capture/images";
import caps from "../../fixtures/qa/image-caps.json";

// Widget QA's images (4.4, 4.6): the caps the app server holds too (sidegrid-server qa_images.rs, the same fixture), the page's store client,
// and the dev server's writer, which keeps them in the repo's git-ignored folder and takes a write from the page only.

/** A PNG chunk: length, type, data, and a CRC the checks do not read. */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  new DataView(out.buffer).setUint32(0, data.length);
  out.set([...type].map((c) => c.charCodeAt(0)), 4);
  out.set(data, 8);
  return out;
}

/** A PNG in shape: its signature, a header of `width` × `height`, `extra` bytes of image data and an end; enough for the checks, which read its chunks only. */
function png(width: number, height: number, extra = 16): Uint8Array {
  const head = new Uint8Array(13);
  new DataView(head.buffer).setUint32(0, width);
  new DataView(head.buffer).setUint32(4, height);
  head.set([8, 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", new Uint8Array(extra).fill(7)), chunk("IEND", new Uint8Array(0))];
  return Uint8Array.from(parts.flatMap((p) => [...p]));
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
    expect(pngSize(png(65_535, 65_535))).toEqual({ width: 65_535, height: 65_535 });
    expect(imageProblem(png(65_535, 65_535))).toContain("over 1920 px");
    expect(referencesProblem(4)).toBeUndefined();
    expect(referencesProblem(5)).toBe("5 reference images, over 4 on a note");
  });

  it("take a whole PNG only: its chunks end at IEND, with nothing after", () => {
    const whole = png(20, 20);
    expect(pngWhole(whole)).toBe(true);
    const trailing = Uint8Array.from([...whole, ...new TextEncoder().encode("<script>alert(1)</script>")]);
    expect(imageProblem(trailing)).toBe("the image is not a whole PNG");
    expect(pngWhole(whole.slice(0, whole.length - 5))).toBe(false);
    expect(pngWhole(whole.slice(0, 33))).toBe(false);
    expect(pngWhole(new Uint8Array(40))).toBe(false);
    // a chunk that claims more than the file has
    const lying = whole.slice();
    new DataView(lying.buffer).setUint32(33, 0xffff_ffff);
    expect(pngWhole(lying)).toBe(false);
  });

  it("find an image's name wherever a note or proposal holds it", () => {
    const [a, b] = ["a".repeat(64), "0123456789abcdef".repeat(4)];
    expect(hashesIn(`{"Clock":{"2x1":{"before":"${a}","refs":["${b}","${"c".repeat(63)}","${"d".repeat(63)}F"]}}}`)).toEqual(new Set([a, b]));
  });

  it("warn from 40 MB and refuse past 50", () => {
    expect(folderProblem(FOLDER_WARN_BYTES)).toEqual({});
    expect(folderProblem(FOLDER_WARN_BYTES + 1).warning).toContain("40 MB of 50 MB");
    expect(folderProblem(FOLDER_MAX_BYTES + 1).refused).toContain("over 50 MB");
    // what the message promises is what the stores do: the oldest unheld images go, and only held ones make it a refusal
    expect(folderProblem(FOLDER_WARN_BYTES + 1).warning).toContain("the oldest images no note holds are removed");
    expect(folderProblem(FOLDER_MAX_BYTES + 1).refused).toContain("every image kept is held by a note or a waiting proposal");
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

  it("scales a capture over the edge or the byte cap down, keeping its aspect, instead of refusing it", async () => {
    const scale = vi.fn(async (_: Uint8Array, w: number, h: number) => png(w, h, 100));
    // a frame on a scaled screen: 2400 px wide, a few bytes, over only the edge
    const wide = png(2400, 640);
    expect(imageProblem(wide)).toContain("over 1920 px");
    const fitted = await fitImage(wide, scale);
    expect(scale).toHaveBeenCalledWith(wide, 1920, 512);
    expect([pngSize(fitted.png), fitted.scale]).toEqual([{ width: 1920, height: 512 }, 0.8]);
    expect(imageProblem(fitted.png)).toBeUndefined();
    expect((await fitImage(png(100, 3840), scale)).scale).toBe(0.5);
    // within both caps: itself, never scaled
    const small = png(634, 269);
    expect((await fitImage(small, scale)).png).toBe(small);
    expect(scale).toHaveBeenCalledTimes(2);
    // over the byte cap: stepped down until it fits
    const heavy = (_: Uint8Array, w: number, h: number) => Promise.resolve(png(w, h, w * h * 3));
    const noisy = await fitImage(png(1000, 500, IMAGE_MAX_BYTES + 1000), heavy);
    expect(noisy.png.length).toBeLessThanOrEqual(IMAGE_MAX_BYTES);
    expect(noisy.scale).toBeLessThan(0.9);
    const size = pngSize(noisy.png)!;
    expect(size.width / size.height).toBeCloseTo(2, 1);
    // what cannot be scaled to fit is refused with why
    await expect(fitImage(png(1000, 500, IMAGE_MAX_BYTES + 1), async () => png(2, 2, IMAGE_MAX_BYTES + 5))).rejects.toThrow("still over 1048576 bytes");
    await expect(fitImage(png(9000, 9000), scale)).rejects.toThrow("too large to scale");
    await expect(fitImage(new TextEncoder().encode("GIF89a, no PNG"), scale)).rejects.toThrow("not a PNG");
  });

  it("keeps a capture over the edge scaled down, and says by how much", async () => {
    const stored = { hash: "a".repeat(64), bytes: 49, width: 1920, height: 512 };
    const get = vi.fn(async () => new Response(JSON.stringify(stored)));
    const scale = vi.fn(async (_: Uint8Array, w: number, h: number) => png(w, h));
    expect(await putFitted(png(2400, 640), { dev: false, fetch: get, scale })).toEqual({ ...stored, scale: 0.8 });
    const sent = JSON.parse((get.mock.lastCall as unknown as [string, RequestInit])[1].body as string) as { png: string };
    expect(pngSize(fromBase64(sent.png))).toEqual({ width: 1920, height: 512 });
    expect((await putFitted(png(30, 20), { dev: false, fetch: get, scale })).scale).toBe(1);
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
  function request(body: unknown, over: { method?: string; url?: string; headers?: Record<string, string | undefined>; peer?: string } = {}): ImagesRequest {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return {
      method: over.method ?? "POST",
      url: over.url ?? "/",
      socket: { remoteAddress: over.peer ?? "127.0.0.1" },
      headers: { ...page, ...over.headers },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(text);
      },
    };
  }
  async function send(req: ImagesRequest, held?: () => ReadonlySet<string> | undefined) {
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
    await imagesHandler(dir, held)(req, out);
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
      [request(body, { peer: "192.168.1.20" }), 403],
      [{ ...request(body), socket: undefined }, 403],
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

  it("sends an image with nosniff, as the server does", async () => {
    const one = png(8, 8);
    await send(request({ png: toBase64(one) }));
    const hash = createHash("sha256").update(one).digest("hex");
    const back = await send(request("", { method: "GET", url: `/${hash}`, headers: { origin: undefined, "sec-fetch-site": undefined } }));
    expect(back.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("at the cap removes the oldest images no note holds, keeps a held one and the new one, and refuses when all are held", async () => {
    const [old, held, young] = ["a", "b", "c"].map((c) => c.repeat(64));
    const file = (hash: string) => path.join(dir, `${hash}.png`);
    for (const [hash, at] of [[old, 1_000], [held, 500], [young, 2_000]] as const) {
      writeFileSync(file(hash), Buffer.alloc(1000));
      utimesSync(file(hash), at, at);
    }
    const fresh = png(9, 9);
    // the folder is full but for 10 bytes short of the new image
    writeFileSync(path.join(dir, "filler.bin"), Buffer.alloc(FOLDER_MAX_BYTES - 3000 - fresh.length + 10));
    // the notes are not known: nothing goes, the image is refused
    expect((await send(request({ png: toBase64(fresh) }), () => undefined)).statusCode).toBe(507);
    expect(existsSync(file(old))).toBe(true);
    // the notes hold `held`: the oldest of the rest goes though `held` is older still
    const res = await send(request({ png: toBase64(fresh) }), () => new Set([held]));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(String(res.body)).warning).toContain("1 oldest no note holds were removed");
    expect([existsSync(file(old)), existsSync(file(held)), existsSync(file(young))]).toEqual([false, true, true]);
    expect(existsSync(path.join(dir, `${createHash("sha256").update(fresh).digest("hex")}.png`))).toBe(true);
    // everything left is held (or no image): refused, and nothing more goes
    writeFileSync(path.join(dir, "filler.bin"), Buffer.alloc(FOLDER_MAX_BYTES));
    const full = await send(request({ png: toBase64(png(10, 10)) }), () => new Set([held, young, createHash("sha256").update(fresh).digest("hex")]));
    expect([full.statusCode, String(full.body)]).toEqual([507, expect.stringContaining("held by a note")]);
    expect([existsSync(file(held)), existsSync(file(young))]).toEqual([true, true]);
  });

  it("is a dev-server plugin only: a build has no writer", () => {
    expect(qaImages(dir)).toMatchObject({ name: "qa-images", apply: "serve" });
  });
});
