import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appIcon,
  ASSET_LIMITS,
  acceptOf,
  AssetError,
  assetErrorMessage,
  assetIdOf,
  assetKind,
  deleteAsset,
  formatBytes,
  listAssets,
  deleteUnused,
  unusedAssets,
  uploadAsset,
  uploadBytes,
  SVG_LIMIT,
} from "@/lib/assets";
import { createLibraryItem, DeletedFilesError, updateLibraryItem } from "@/lib/library";
import { clearDraft, newDraftKey, writeDraft } from "@/lib/config-drafts";

const ID = `${"a".repeat(64)}.png`;

const respond = (status: number, body?: unknown) => {
  const fn = vi.fn(async (_input: string, _init?: RequestInit) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status })
  );
  vi.stubGlobal("fetch", fn);
  return fn;
};

/** A File whose `size` is faked (no need to allocate hundreds of MB). */
const fileOf = (type: string, size = 10, name = "f") => {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
};

afterEach(() => vi.unstubAllGlobals());

describe("uploadAsset", () => {
  it("posts the raw file with its type and the asset header", async () => {
    const fetch = respond(200, { id: ID, url: `/api/assets/${ID}`, type: "image/png", size: 10 });
    const file = fileOf("image/png");
    expect(await uploadAsset(file)).toEqual({ id: ID, url: `/api/assets/${ID}`, type: "image/png", size: 10 });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("/api/assets");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(file);
    expect(init?.headers).toEqual({ "X-Dashboard-Asset": "1", "Content-Type": "image/png" });
  });

  it("refuses unsupported and oversized files before sending them", async () => {
    const fetch = respond(200, {});
    await expect(uploadAsset(fileOf("image/svg+xml"))).rejects.toThrow(/Unsupported/);
    await expect(uploadAsset(fileOf(""))).rejects.toThrow(/Unsupported/);
    await expect(uploadAsset(fileOf("image/png", ASSET_LIMITS.image + 1))).rejects.toThrow(/Too large/);
    await expect(uploadAsset(fileOf("video/mp4", ASSET_LIMITS.video + 1))).rejects.toThrow(/Too large/);
    expect(fetch).not.toHaveBeenCalled();
    // A video may be bigger than the image limit.
    respond(200, { id: ID });
    await expect(uploadAsset(fileOf("video/webm", ASSET_LIMITS.image + 1))).resolves.toEqual({ id: ID });
  });

  it("types an untyped file from its extension", async () => {
    const fetch = respond(200, { id: ID });
    await uploadAsset(fileOf("", 10, "clip.WEBM"));
    await uploadAsset(fileOf("", 10, "clip.mkv"));
    expect(fetch.mock.calls.map((c) => (c[1]?.headers as Record<string, string> | undefined)?.["Content-Type"])).toEqual(["video/webm", "video/x-matroska"]);
    await expect(uploadAsset(fileOf("", 10, "page.html"))).rejects.toThrow(/Unsupported/);
  });

  it("refuses a file of the other kind when the field expects one", async () => {
    const fetch = respond(200, { id: ID });
    await expect(uploadAsset(fileOf("video/webm"), "image")).rejects.toThrow(/takes an image/);
    await expect(uploadAsset(fileOf("image/png"), "video")).rejects.toThrow(/takes a video/);
    expect(fetch).not.toHaveBeenCalled();
    await expect(uploadAsset(fileOf("video/webm"), "video")).resolves.toEqual({ id: ID });
  });

  it("asks for a restart when the server predates uploads", async () => {
    respond(404);
    await expect(uploadAsset(fileOf("image/png"))).rejects.toThrow(/restart it/);
  });

  it("turns the server's refusals into messages", async () => {
    respond(413);
    await expect(uploadAsset(fileOf("image/png"))).rejects.toThrow(/Too large/);
    respond(403);
    await expect(uploadAsset(fileOf("image/png"))).rejects.toThrow(/ALLOW_REMOTE_UPLOAD/);
    respond(415);
    await expect(uploadAsset(fileOf("image/png"))).rejects.toBeInstanceOf(AssetError);
  });

  it("reports an unreachable server", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    await expect(uploadAsset(fileOf("image/png"))).rejects.toThrow(/could not be reached/);
  });
});

describe("library requests", () => {
  it("lists assets and the unused ones", async () => {
    const fetch = respond(200, [{ id: ID }]);
    expect(await listAssets()).toEqual([{ id: ID }]);
    expect(await unusedAssets()).toEqual([{ id: ID }]);
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["/api/assets", "/api/assets?unused=1"]);
  });

  it("an asset an unsaved draft in this browser names is not unused, even when the draft is damaged", async () => {
    const other = `${"b".repeat(64)}.png`;
    const stored: Record<string, string> = { "infopanel-dashboard:draft:v1:1": `{"config": "/api/assets/${ID}` };
    vi.stubGlobal("localStorage", Object.defineProperty({ ...stored }, "getItem", { value: (key: string) => stored[key] ?? null }));
    respond(200, [{ id: ID }, { id: other }]);
    expect(await unusedAssets()).toEqual([{ id: other }]);
  });

  it("cleans up with one request, leaving out what unsaved work here names", async () => {
    const drafted = `${"b".repeat(64)}.png`;
    const stored: Record<string, string> = { "infopanel-dashboard:draft:v1:1": drafted };
    vi.stubGlobal("localStorage", Object.defineProperty({ ...stored }, "getItem", { value: (key: string) => stored[key] ?? null }));
    const fetch = respond(200, { deleted: [ID], used: [], failed: [] });
    expect(await deleteUnused([ID, drafted])).toEqual({ deleted: [ID], used: [drafted], failed: [] });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect([url, init.method, init.body]).toEqual(["/api/assets/clean-up", "POST", JSON.stringify({ ids: [ID] })]);
    expect(init.headers).toMatchObject({ "X-Dashboard-Asset": "1" });
    expect(await deleteUnused([drafted])).toEqual({ deleted: [], used: [drafted], failed: [] });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("asked for today's uses only, leaves other windows' drafts out but not this window's", async () => {
    const own = `${"c".repeat(64)}.png`;
    const stored: Record<string, string> = { "infopanel-dashboard:draft:v1:other": ID };
    vi.stubGlobal("localStorage", Object.defineProperty({ ...stored, setItem: () => {} }, "getItem", { value: (key: string) => stored[key] ?? null }));
    const key = newDraftKey();
    writeDraft(key, null, { src: own } as never);
    const fetch = respond(200, { deleted: [ID], used: [], failed: [] });
    expect(await deleteUnused([ID, own], "current")).toEqual({ deleted: [ID], used: [own], failed: [] });
    expect((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body).toBe(JSON.stringify({ ids: [ID], current: true }));
    vi.unstubAllGlobals();
    clearDraft(key);
  });

  it("says why a clean up deleted nothing", async () => {
    respond(503);
    await expect(deleteUnused([ID])).rejects.toThrow(/can't read everything/);
    await expect(unusedAssets()).rejects.toThrow(/can't read everything/);
    // a server from before the clean up route
    respond(404);
    await expect(deleteUnused([ID])).rejects.toThrow(/older version/);
  });

  it("deletes with the asset header", async () => {
    const fetch = respond(204);
    await deleteAsset(ID);
    expect(fetch).toHaveBeenCalledWith(`/api/assets/${ID}`, { method: "DELETE", headers: { "X-Dashboard-Asset": "1" } });
    respond(404);
    await expect(deleteAsset(ID)).rejects.toThrow(/no longer/);
  });
});

describe("a library save refused for files deleted since", () => {
  const item = { kind: "image", name: "a" } as const;

  it("says what to do, and passes any other refusal on", async () => {
    respond(422, { error: "x", missing: ["a"], accept: "t" });
    await expect(createLibraryItem(item)).rejects.toThrow("a file it uses was deleted from the server. Add it again, then save again.");
    respond(422, { error: "x", missing: ["a", "b"], accept: "t" });
    await expect(createLibraryItem(item)).rejects.toThrow("2 files it uses were deleted from the server. Add them again, then save again.");
    // The server could not tell: not said to be deleted, and it can still go on without them.
    respond(422, { error: "x", missing: ["a", "b"], accept: "t", unchecked: true });
    const unknown = await createLibraryItem(item).catch((e: unknown) => e);
    expect((unknown as DeletedFilesError).message).toBe("the server can't check right now whether 2 files it uses were deleted. Save again in a moment.");
    expect((unknown as DeletedFilesError).accept).toBe("t");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("name is required", { status: 400 })));
    await expect(createLibraryItem({ kind: "image", name: "" })).rejects.toThrow("name is required");
  });

  it("never sends it again by itself, also in the desktop app, whose confirm answers later", async () => {
    vi.stubGlobal("window", { confirm: vi.fn(async () => false) });
    // A second request would be taken.
    const answers = [Response.json({ error: "x", missing: ["a"], accept: "t" }, { status: 422 }), Response.json({ id: "lib_1" }, { status: 201 })];
    const fetch = vi.fn(async () => answers.shift()!);
    vi.stubGlobal("fetch", fetch);
    const refused = await createLibraryItem(item).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(DeletedFilesError);
    expect((refused as DeletedFilesError).accept).toBe("t");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("goes without the files only when told to, for those files", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ id: "lib_1" }));
    vi.stubGlobal("fetch", fetch);
    await createLibraryItem(item, "t");
    await updateLibraryItem("lib_1", { name: "b" }, "u");
    await updateLibraryItem("lib_1", { name: "c" });
    expect(fetch.mock.calls.map(([, init]) => (init!.headers as Record<string, string>)["X-Accept-Missing"])).toEqual(["t", "u", undefined]);
  });
});

describe("helpers", () => {
  it("maps MIME types to kinds", () => {
    expect(assetKind("image/avif")).toBe("image");
    expect(assetKind("video/webm")).toBe("video");
    expect(assetKind("video/x-matroska")).toBe("video");
    expect(assetKind("image/svg+xml")).toBeUndefined();
  });

  it("accepts each kind's types and extensions", () => {
    expect(acceptOf("video")).toBe("video/mp4,video/webm,video/x-matroska,.mp4,.m4v,.webm,.mkv");
    expect(acceptOf("image").split(",")).toContain(".jpeg");
  });

  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(25 * 1024 * 1024)).toBe("25 MB");
  });

  it("has a fallback message with the status", () => {
    expect(assetErrorMessage(500)).toMatch(/500/);
  });

  it("finds the asset id in a URL", () => {
    expect(assetIdOf(`/api/assets/${ID}`)).toBe(ID);
    expect(assetIdOf(`http://127.0.0.1:3922/api/assets/${ID}`)).toBe(ID);
    expect(assetIdOf("https://example.com/a.png")).toBeUndefined();
    expect(assetIdOf(undefined)).toBeUndefined();
  });
});

describe("uploadBytes", () => {
  it("posts the bytes with their type, and asks again while the server is busy", async () => {
    const answers = [429, 429, 200];
    const fetch = vi.fn(async () => {
      const status = answers.shift()!;
      return new Response(status === 200 ? JSON.stringify({ id: ID }) : null, { status });
    });
    vi.stubGlobal("fetch", fetch);
    const waits: number[] = [];
    const out = await uploadBytes(new Uint8Array([1, 2]), "image/png", async (ms) => void waits.push(ms));
    expect(out).toEqual({ id: ID });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([250, 500]);
    const init = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.headers).toEqual({ "X-Dashboard-Asset": "1", "Content-Type": "image/png" });
  });

  it("gives up on a server that stays busy, and says why for other refusals", async () => {
    respond(429);
    await expect(uploadBytes(new Uint8Array([1]), "image/png", async () => {})).rejects.toThrow(/stayed busy/);
    respond(415);
    await expect(uploadBytes(new Uint8Array([1]), "image/svg+xml", async () => {})).rejects.toThrow(/does not take this file type/);
  });

  it("runs at most two uploads at once, queueing the rest", async () => {
    let inFlight = 0;
    let most = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      most = Math.max(most, ++inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return new Response(JSON.stringify({ id: ID }), { status: 200 });
    }));
    const all = await Promise.all(Array.from({ length: 7 }, () => uploadBytes(new Uint8Array([1]), "image/png")));
    expect(all).toHaveLength(7);
    expect(most).toBe(2);
  });

  it("frees its slot when an upload fails", async () => {
    respond(415);
    await Promise.allSettled([1, 2, 3].map(() => uploadBytes(new Uint8Array([1]), "image/png", async () => {})));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: ID }), { status: 200 })));
    await expect(uploadBytes(new Uint8Array([1]), "image/png")).resolves.toEqual({ id: ID });
  });
});

describe("SVG in a field that asks for it (P5: a rail icon or logo)", () => {
  const SVG_ID = `${"b".repeat(64)}.svg`;

  it("is taken only where asked, typed from its extension, and kept within the SVG limit", async () => {
    expect(acceptOf("image")).not.toContain("svg");
    expect(acceptOf("image", true).split(",")).toEqual(expect.arrayContaining(["image/svg+xml", ".svg", "image/png", "image/gif", "image/webp"]));
    const fetch = respond(200, { id: SVG_ID });
    await expect(uploadAsset(fileOf("", 10, "logo.svg"), "image", true)).resolves.toEqual({ id: SVG_ID });
    expect(fetch.mock.calls[0][1]?.headers).toEqual({ "X-Dashboard-Asset": "1", "Content-Type": "image/svg+xml" });
    await expect(uploadAsset(fileOf("image/svg+xml", SVG_LIMIT + 1), "image", true)).rejects.toThrow(/SVG images up to 256 KB/);
    expect(fetch).toHaveBeenCalledTimes(1);
    // elsewhere an SVG stays unsupported
    await expect(uploadAsset(fileOf("image/svg+xml"), "image")).rejects.toThrow(/Unsupported/);
  });

  it("says so when the server can't read or sanitise the SVG", async () => {
    respond(415);
    await expect(uploadAsset(fileOf("image/svg+xml"), "image", true)).rejects.toThrow(/could not be read as an image/);
  });
});

describe("appIcon", () => {
  it("asks the server for a program's icon with the asset header and JSON", async () => {
    const fetch = respond(200, { id: ID, url: `/api/assets/${ID}`, type: "image/png", size: 10 });
    await expect(appIcon("Chat.exe")).resolves.toMatchObject({ id: ID });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("/api/assets/app-icon");
    expect(init).toMatchObject({ method: "POST", body: JSON.stringify({ exe: "Chat.exe" }), headers: { "X-Dashboard-Asset": "1", "Content-Type": "application/json" } });
  });

  it("says why there is no icon", async () => {
    respond(404);
    await expect(appIcon("Gone.exe")).rejects.toThrow(/start the program once/);
    respond(403);
    await expect(appIcon("Chat.exe")).rejects.toThrow(/on the computer that runs InfoPanel Studio/);
    respond(501);
    await expect(appIcon("Chat.exe")).rejects.toThrow(/Windows only/);
  });
});
