// The example packages offered as downloads (Phase 8): each holds its package's files as the repository has them.
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { EXAMPLES, exampleFiles } from "@/components/marketplace/examples";
import { listEntries } from "@/lib/infopanel/zip";

const walk = (dir: string, base = dir): string[] =>
  readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n), base) : [relative(base, join(dir, n)).split("\\").join("/")]));

describe("the example downloads", () => {
  it.each(EXAMPLES.map((e) => [e.id, e] as const))("%s holds every file of its folder", async (_, e) => {
    // the font is fetched by its URL: Node reads it from the folder instead
    vi.stubGlobal("fetch", async (url: string) => new Response(new Uint8Array([1, 2, 3]), { status: url ? 200 : 404 }));
    const files = (await exampleFiles(e)).map((f) => f.name);
    expect(files).toEqual(walk(e.folder.slice(1, -1)).sort((a, b) => a.localeCompare(b)));
    expect(files.some((f) => f === "widget.json" || f === "theme.json")).toBe(true);
    vi.unstubAllGlobals();
  });

  it("are ZIPs a package reader can list", async () => {
    const { exampleZip } = await import("@/components/marketplace/examples");
    const names = listEntries(await exampleZip(EXAMPLES[0])).map((x) => x.name);
    expect(names).toContain("widget.json");
  });
});
