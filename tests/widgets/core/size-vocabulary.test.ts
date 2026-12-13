import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import allowlist from "./size-allowlist.json";

// A widget reads its size through the size classes (`core/size-class.ts`), not its own px edges. This counts the lines of
// `src/widgets/**` (outside `core/`) that compare a size to a number, and holds each file to the count in `size-allowlist.json`:
// the list only ever shrinks, and stays exact.
//
// The pattern is the investigation's (INVESTIGATION-1.md, "Ad-hoc px thresholds"): a size identifier, `< > <= >=`, then a number that is
// not 0 or 1 (a negative one too), or a named ALL_CAPS constant (`outerH < SMALL_H`); and the same reversed (`300 > w`). A line counts
// once however many comparisons it holds, and a line that also compares to 0 or 1 (`w > 0 && w < 300`) counts, which the
// investigation's grep left out. Comments are not read (a `//` tail, a `/* */` block).
//
// What it still does not see, so the total is a floor, not a census: an identifier outside the list (`props.w`, `cardW`, `innerWidth`),
// `Math.min(w, h) < 200`, an edge held in a variable (`const edge = 300; w < edge`), a comparison split over two lines, a second comparison
// on a counted line, and one comparison removed while another is added in the same file (the count is per file). A `//` inside a string
// cuts that line early. A Biome reformat that splits or joins a line moves the count and asks for an allowlist edit.
const ID = String.raw`(?:w|h|width|height|outerW|outerH|innerW|innerH|box\.w|box\.h|cw|ch|side|W|H)`;
const OP = String.raw`(?:<=|>=|<|>)`;
const NUM = String.raw`-?(?!(?:0|1)(?![\d.]))\d`;
const CONST = String.raw`[A-Z][A-Z0-9_]+\b`;
const SIZE = new RegExp(String.raw`\b${ID}\s*${OP}\s*(?:${NUM}|${CONST})|(?<![\w.])(?:${NUM}|${CONST})[\d.]*\s*${OP}\s*\b${ID}(?![\w.(])`);

/** A source with its comments blanked: block comments (their lines kept, empty) and `//` tails. */
const code = (text: string): string[] =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\r\n]/g, ""))
    .split(/\r?\n/)
    .map((line) => line.replace(/(?<!:)\/\/.*$/, ""));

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
      .map((file) => [file, code(readFileSync(join(process.cwd(), file), "utf8")).filter((line) => SIZE.test(line)).length] as const)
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
