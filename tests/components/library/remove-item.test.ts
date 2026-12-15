import { beforeEach, describe, expect, it, vi } from "vitest";
import { AssetError } from "@/lib/assets";
import type { IconSource } from "@/lib/effects/icon";
import { withElementFile } from "@/lib/infopanel/canvas-edit";
import { elementOf } from "@/lib/infopanel/elements/apply";
import { newComposite } from "@/lib/infopanel/elements/create";
import { defaultPalette } from "@/lib/infopanel/elements/palette";
import { normalizeElement } from "@/lib/infopanel/elements/spec";
import { newStored, readStored } from "@/lib/infopanel/import/stored";
import type { LibraryItem } from "@/lib/library";
import { filesToDrop, removeBlocked, removedText, removeItem, usedElsewhere } from "@/components/library/remove-item";

const api = vi.hoisted(() => ({
  deleteAsset: vi.fn(async (_id: string) => {}),
  listAssets: vi.fn(async () => [] as { id: string }[]),
  unusedAssets: vi.fn(async (_item?: string, _use?: string) => [] as { id: string }[]),
  deleteLibraryItem: vi.fn(async () => {}),
  getLibraryItem: vi.fn(),
}));
/** The server's clean up: it deletes those of the ids `unusedAssets` lists at that moment. */
const deleteUnused = async (ids: string[]) => {
  const free = new Set((await api.unusedAssets()).map((a) => a.id));
  const done = { deleted: [] as string[], used: ids.filter((i) => !free.has(i)), failed: [] as string[] };
  for (const i of ids.filter((i) => free.has(i))) await api.deleteAsset(i).then(() => done.deleted.push(i), () => done.failed.push(i));
  return done;
};
vi.mock("@/lib/assets", async (importOriginal) => ({ ...(await importOriginal<object>()), deleteUnused: (ids: string[]) => deleteUnused(ids), unusedAssets: api.unusedAssets, listAssets: api.listAssets }));
vi.mock("@/lib/library", async (importOriginal) => ({ ...(await importOriginal<object>()), deleteLibraryItem: api.deleteLibraryItem, getLibraryItem: api.getLibraryItem }));

const id = (c: string) => `${c.repeat(64)}.png`;
const item = (over: Partial<LibraryItem> = {}) => ({ id: "i", kind: "image", name: "a", createdAt: "", updatedAt: "", files: [id("a")], meta: {}, copies: [], ...over }) as LibraryItem;

beforeEach(() => vi.clearAllMocks());

describe("filesToDrop", () => {
  it("leaves out a file the studio's config names", () => {
    expect(filesToDrop([id("a"), id("b")], `{"src":"/api/assets/${id("b")}"}`)).toEqual([id("a")]);
  });

  it("names each file once", () => {
    expect(filesToDrop([id("a"), id("a")], "")).toEqual([id("a")]);
  });
});

describe("removeItem", () => {
  it("deletes the item, then its unused file", async () => {
    api.unusedAssets.mockResolvedValue([{ id: id("a") }]);
    expect(await removeItem(item(), () => "")).toEqual({ deleted: 1, kept: 0 });
    expect(api.deleteLibraryItem).toHaveBeenCalledWith("i");
    expect(api.deleteAsset).toHaveBeenCalledWith(id("a"));
    expect(api.deleteLibraryItem.mock.invocationCallOrder[0]).toBeLessThan(api.unusedAssets.mock.invocationCallOrder[0]);
  });

  it("keeps a file something still uses, and says so", async () => {
    api.unusedAssets.mockResolvedValue([]);
    expect(await removeItem(item(), () => "")).toEqual({ deleted: 0, kept: 0, inUse: 1 });
    expect(api.deleteAsset).not.toHaveBeenCalled();
  });

  it("drops a gauge's frames, loading data left out of the list", async () => {
    api.getLibraryItem.mockResolvedValue({ data: { frames: [{ id: id("b") }, { id: id("c") }] } });
    api.unusedAssets.mockResolvedValue([{ id: id("b") }, { id: id("c") }]);
    expect(await removeItem(item({ kind: "gauge", files: [], dataSize: 10 }), () => "")).toEqual({ deleted: 2, kept: 0 });
    expect(api.deleteAsset.mock.calls.map((c) => (c as unknown[])[0])).toEqual([id("b"), id("c")]);
  });

  it("asks for nothing more when the item holds no file", async () => {
    expect(await removeItem(item({ kind: "panel", files: [] }), () => "")).toEqual({ deleted: 0, kept: 0 });
    expect(api.unusedAssets).not.toHaveBeenCalled();
  });

  it("deletes no file when the item delete fails", async () => {
    api.deleteLibraryItem.mockRejectedValueOnce(new Error("nope"));
    await expect(removeItem(item(), () => "")).rejects.toThrow("nope");
    expect(api.deleteAsset).not.toHaveBeenCalled();
  });

  it("keeps a file the live config names, read after the item is gone", async () => {
    api.unusedAssets.mockResolvedValue([{ id: id("a") }]);
    let live = "";
    api.deleteLibraryItem.mockImplementationOnce(async () => {
      live = `/api/assets/${id("a")}`;
    });
    expect(await removeItem(item(), () => live)).toEqual({ deleted: 0, kept: 0, inUse: 1 });
    expect(api.deleteAsset).not.toHaveBeenCalled();
  });

  it("counts a file whose delete fails, and still deletes the others", async () => {
    api.unusedAssets.mockResolvedValue([{ id: id("a") }, { id: id("b") }]);
    api.deleteAsset.mockRejectedValueOnce(new Error("busy"));
    expect(await removeItem(item({ files: [id("a"), id("b")] }), () => "")).toEqual({ deleted: 1, kept: 1 });
    expect(api.deleteAsset).toHaveBeenCalledTimes(2);
  });

  it("counts the files in use apart from those that failed, whether the live config or the server names them", async () => {
    api.unusedAssets.mockResolvedValue([{ id: id("a") }, { id: id("b") }, { id: id("d") }]);
    api.deleteAsset.mockRejectedValueOnce(new Error("busy"));
    expect(await removeItem(item({ files: ["a", "b", "c", "d"].map(id) }), () => id("d"))).toEqual({ deleted: 1, kept: 1, inUse: 2 });
  });

  it("passes on why nothing could be deleted", async () => {
    api.unusedAssets.mockRejectedValueOnce(new AssetError("The server can't read everything"));
    const r = await removeItem(item({ kind: "gauge" }), () => "");
    expect(r).toEqual({ deleted: 0, kept: 1, why: "The server can't read everything" });
    expect(removedText("Arc", r)).toBe("Removed Arc; 1 file could not be deleted: The server can't read everything");
  });

  it("reports the files kept when the unused scan fails", async () => {
    api.unusedAssets.mockRejectedValueOnce(new Error("down"));
    expect(await removeItem(item(), () => "")).toEqual({ deleted: 0, kept: 1 });
  });
});

describe("removeBlocked: a file item stays while the studio's config names its file", () => {
  it("refuses an image a screen shows", async () => {
    expect(await removeBlocked(item(), () => `{"src":"/api/assets/${id("a")}"}`)).toBe("used");
  });

  it("refuses a video or an SVG the same way", async () => {
    for (const kind of ["video", "svg"] as const) expect(await removeBlocked(item({ kind }), () => `{"src":"/api/assets/${id("a")}"}`)).toBe("used");
  });

  it("lets a file nothing in the config names go, whatever the server's unused scan says of it", async () => {
    // The scan reads the Library items too, so while the item still exists it lists its own file as used: that is not a reason to refuse.
    api.unusedAssets.mockResolvedValue([]);
    expect(await removeBlocked(item(), () => `{"src":"/api/assets/${id("b")}"}`)).toBeNull();
    expect(api.unusedAssets).not.toHaveBeenCalled();
  });

  it("refuses a file a canvas zone in the config carries (its asset table names the hash)", async () => {
    const config = JSON.stringify({ zones: [{ canvas: { assets: [{ hash: "a".repeat(64), name: "bg.png" }] } }] });
    expect(await removeBlocked(item(), () => config)).toBe("used");
  });

  it("refuses a file a saved InfoPanel profile or a gauge in the Library holds", async () => {
    const profile = item({ id: "p", kind: "canvas", files: [id("a")] });
    const gauge = item({ id: "g", kind: "gauge", files: [], data: { frames: [{ id: id("a") }] } as never });
    expect(await removeBlocked(item(), () => "", [profile])).toBe("used");
    expect(await removeBlocked(item(), () => "", [gauge])).toBe("used");
    expect(await removeBlocked(item(), () => "", [item({ id: "o", files: [id("b")] })])).toBeNull();
  });

  it("never blocks a gauge, panel, profile or font: removeItem keeps their used files", async () => {
    for (const kind of ["gauge", "panel", "canvas", "font"] as const) expect(await removeBlocked(item({ kind }), () => id("a"))).toBeNull();
  });

  it("then removeItem still keeps a file another item or a canvas holds: the scan lists only unused ones", async () => {
    api.unusedAssets.mockResolvedValue([]);
    expect(await removeItem(item(), () => "")).toEqual({ deleted: 0, kept: 0, inUse: 1 });
    expect(api.deleteAsset).not.toHaveBeenCalled();
  });
});

describe("usedElsewhere: what the page's own config can't show, asked before a file item goes", () => {
  /** What the server lists as unused, counting any use or only those of today. */
  const unused = (any: string[], current: string[]) =>
    api.unusedAssets.mockImplementation(async (_item?: string, use?: string) => (use === "current" ? current : any).map((i) => ({ id: i })));
  beforeEach(() => void api.listAssets.mockResolvedValue([{ id: id("a") }]));

  it("tells a file the saved screens use from one only a draft, a backup or an older canvas names", async () => {
    unused([], []);
    expect(await usedElsewhere(item())).toBe("used");
    unused([], [id("a")]);
    expect(await usedElsewhere(item())).toBe("elsewhere");
    expect(api.unusedAssets).toHaveBeenCalledWith("i", "any");
    unused([id("a")], [id("a")]);
    expect(await usedElsewhere(item())).toBeNull();
  });

  it("asked to delete anyway, still refuses a file a screen uses by now", async () => {
    unused([], [id("a")]);
    expect(await usedElsewhere(item(), true)).toBeNull();
    unused([], []);
    expect(await usedElsewhere(item(), true)).toBe("used");
  });

  it("does not count a file that is gone from the server", async () => {
    unused([], []);
    api.listAssets.mockResolvedValue([]);
    expect(await usedElsewhere(item())).toBeNull();
  });

  it("rejects when it can't be known, and never asks for an item that is not one file", async () => {
    api.unusedAssets.mockRejectedValueOnce(new Error("can't be read"));
    await expect(usedElsewhere(item())).rejects.toThrow("can't be read");
    vi.clearAllMocks();
    expect(await usedElsewhere(item({ kind: "gauge" }))).toBeNull();
    expect(api.unusedAssets).not.toHaveBeenCalled();
  });
});

describe("removedText", () => {
  it("says what went and what stayed", () => {
    expect(removedText("Arc", { deleted: 0, kept: 0 })).toBe("Removed Arc");
    expect(removedText("Arc", { deleted: 1, kept: 0 })).toBe("Removed Arc and its file");
    expect(removedText("Arc", { deleted: 12, kept: 0 })).toBe("Removed Arc and its 12 files");
    expect(removedText("Arc", { deleted: 0, kept: 0, inUse: 1 })).toBe("Removed Arc; 1 file stays, as it is still in use");
    expect(removedText("Arc", { deleted: 3, kept: 1, inUse: 2 })).toBe("Removed Arc and 3 of its files; 2 files stay, as they are still in use; 1 file could not be deleted");
  });
});

describe("an icon used only by a Drives tile", () => {
  // The icon is picked for one drive and joins the canvas's files; nothing else names it.
  const hash = "d".repeat(64);
  const iconId = `${hash}.png`;
  const canvasWith = () => {
    const stored = newStored({ name: "Drives", width: 800, height: 480 });
    const profile = readStored(stored).profile;
    const drives = newComposite("drives", profile, defaultPalette(profile), [], 0, 0);
    const make = (source: IconSource) => normalizeElement({ ...elementOf(drives), icons: { "Drive 1": source } });
    return withElementFile(stored, profile, [drives], "0", { name: "disk.png", hash, type: "png", size: 8 }, make)!;
  };
  /** What the server's `?unused=1` answers: the files whose hash no stored canvas text names. */
  const unusedBy = (canvas: unknown) => (JSON.stringify(canvas).includes(hash) ? [] : [{ id: iconId }]);

  it("is kept when the Library item goes: the canvas names its file", async () => {
    const canvas = canvasWith();
    expect(JSON.stringify(canvas)).toContain(hash);
    api.unusedAssets.mockResolvedValue(unusedBy(canvas));
    expect(await removeItem(item({ files: [iconId] }), () => "")).toEqual({ deleted: 0, kept: 0, inUse: 1 });
    expect(api.deleteAsset).not.toHaveBeenCalled();
  });

  it("is kept while the studio's unsaved config names it, even if the saved canvas doesn't yet", async () => {
    api.unusedAssets.mockResolvedValue([{ id: iconId }]);
    expect(await removeItem(item({ files: [iconId] }), () => JSON.stringify({ zones: [{ canvas: canvasWith() }] }))).toEqual({ deleted: 0, kept: 0, inUse: 1 });
    expect(api.deleteAsset).not.toHaveBeenCalled();
  });

  it("is deleted once the Drives tile no longer has it", async () => {
    api.unusedAssets.mockResolvedValue(unusedBy({ assets: [] }));
    expect(await removeItem(item({ files: [iconId] }), () => "")).toEqual({ deleted: 1, kept: 0 });
  });
});
