import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { generate } from "../../tools/looks/generate.mjs";

// The files tools/looks/generate.mjs writes: a change to the source (src/looks/, DEFAULT_THEME) without `npm run looks:gen`
// fails here, and so does a hand edit of a generated block.
const generated = await generate();

describe("the generated files", () => {
  it.each([...generated.keys()])("%s is in sync with its source", (file) => {
    const current = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
    expect(current).toBe(generated.get(file));
  });
});

describe("the hand-written CSS beside a generated block", () => {
  // A name a block writes must not be declared again by hand in the same file: the later one would win unseen.
  const BLOCK = /\/\* @generated:begin ([\w-]+)[\s\S]*?@generated:end \1 \*\//g;
  const DECLARED = /(--[\w-]+)\s*:/g;
  it.each([...generated.keys()].filter((f) => f.endsWith(".css")))("%s declares no generated name by hand", (file) => {
    const text = generated.get(file)!;
    const written = new Set([...text.matchAll(BLOCK)].flatMap((b) => [...b[0].matchAll(DECLARED)].map((m) => m[1])));
    const byHand = [...text.replace(BLOCK, "").matchAll(DECLARED)].map((m) => m[1]).filter((name) => written.has(name));
    expect(byHand).toEqual([]);
  });
});

// The CLI runs the sources under plain Node (no bundler, no `@/` aliases): a source it loads that imports through an alias breaks
// `npm run looks:gen` while the test above, under vitest, still passes.
describe("the generator under plain Node", () => {
  it("runs as `npm run looks:gen -- --check` does", async () => {
    const { spawnSync } = await import("node:child_process");
    const run = spawnSync(process.execPath, ["tools/looks/generate.mjs", "--check"], { encoding: "utf8" });
    expect(run.stderr.split("\n").find((l) => /Error/.test(l)) ?? "", run.stderr.slice(0, 400)).toBe("");
    expect(run.status).toBe(0);
  });
});
