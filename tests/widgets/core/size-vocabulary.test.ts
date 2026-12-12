import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import allowlist from "./size-allowlist.json";

// A widget reads its size through the size classes (`core/size-class.ts`), not its own px edges. This counts the lines of
// `src/widgets/**` (outside `core/`) that compare a size to a number, and holds each file to the count in `size-allowlist.json`:
// the list only ever shrinks, and stays exact.
//
// The pattern is the investigation's (INVESTIGATION-1.md, "Ad-hoc px thresholds"): a size identifier, `< > <= >=`, then a number that is
// not 0 or 1. It counts a line once, and counts a line that also compares to 0 or 1 (`w > 0 && w < 300`), which the investigation's
// grep left out: 178 lines today against its 150.
const SIZE = /\b(?:w|h|width|height|outerW|outerH|innerW|innerH|box\.w|box\.h|cw|ch|side|W|H)\s*(?:<=|>=|<|>)\s*(?!(?:0|1)(?![\d.]))\d/;

const ROOT = "src/widgets";

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) return path === `${ROOT}/core` ? [] : sources(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

const counts = (): Record<string, number> =>
  Object.fromEntries(
    sources(ROOT)
      .map((file) => [file, readFileSync(join(process.cwd(), file), "utf8").split(/\r?\n/).filter((line) => SIZE.test(line)).length] as const)
      .filter(([, n]) => n > 0),
  );

describe("size vocabulary", () => {
  const found = counts();
  const allowed = allowlist as Record<string, number>;

  it("lets no file compare a size to a px edge beyond its allowlist, and no new file start", () => {
    const over = Object.entries(found)
      .filter(([file, n]) => n > (allowed[file] ?? 0))
      .map(([file, n]) => `${file}: ${n} comparisons, ${allowed[file] === undefined ? "not in the allowlist" : `allowed ${allowed[file]}`}; use sizeClassOf / isRoomy / PriorityRow (core) instead`);
    expect(over).toEqual([]);
  });

  it("keeps the allowlist exact: lower it when a count falls", () => {
    const stale = Object.entries(allowed)
      .filter(([file, n]) => (found[file] ?? 0) < n)
      .map(([file]) => `lower the allowlist for ${file} to ${found[file] ?? 0}`);
    expect(stale).toEqual([]);
  });
});
