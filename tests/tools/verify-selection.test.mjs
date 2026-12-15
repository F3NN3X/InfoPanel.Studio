import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveChanges } from "../../tools/verify/map.mjs";
import { buildPlan } from "../../tools/verify/plan.mjs";
import { compareSelection, expectedFiles, isIdentical, makeSelection, materializeSelections, readSelection, selectionProblems, writeSelection } from "../../tools/verify/selection.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const dirs = [];
const scratch = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selection-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const map = {
  checks: {
    unit: { cmd: "vt related {tests}", fastCmd: "vt run {tests}", fullCmd: "vt all", manifest: "node run.mjs {manifest}", fullSeconds: 37, tests: ["tests/**/*.test.ts"], testsExclude: ["tests/server/**"], related: true },
  },
  features: [{ id: "a", paths: ["src/a/**"], tests: ["tests/a/**"], checks: ["unit"] }],
};
const plan = (changed, tracked, extra = {}) => {
  const { byFeature } = resolveChanges(changed, map);
  const features = [...byFeature.keys()].map((id) => map.features.find((f) => f.id === id));
  return buildPlan({ map, features, changed, mode: "default", tracked, exists: () => true, platform: "linux", ...extra });
};
const unit = (p) => p.steps.find((s) => s.id === "unit");

describe("a unit selection by manifest (F-023)", () => {
  const many = Array.from({ length: 400 }, (_, i) => `tests/a/long-name-number-${i}.test.ts`);

  it("keeps a long exact selection exact, with a command that names only the manifest", () => {
    const step = unit(plan(["src/a/x.ts"], many, { mode: "fast" }));
    expect(step.fallback).toBeUndefined();
    expect(step.cmd).toBe(`node run.mjs ${step.selection.path}`);
    expect(step.cmd.length).toBeLessThan(120);
    expect(step.selection).toMatchObject({ mode: "exact", related: [] });
    expect(step.selection.tests).toEqual(many);
  });

  it("is related mode in the default mode: the tests, the changed tests and the changed sources", () => {
    const step = unit(plan(["src/a/x.ts", "tests/a/long-name-number-3.test.ts"], many));
    expect(step.selection).toMatchObject({ mode: "related", related: ["src/a/x.ts"] });
    expect(step.selection.tests).toHaveLength(400);
  });

  it("adds a changed test outside the features' own, and leaves out a missing or excluded one", () => {
    const tracked = [...many, "tests/other/c.test.ts"];
    const exists = (file) => file !== "tests/a/long-name-number-0.test.ts";
    const step = unit(plan(["src/a/x.ts", "tests/other/c.test.ts", "tests/server/s.test.ts"], tracked, { mode: "fast", exists }));
    expect(step.selection.tests).toContain("tests/other/c.test.ts");
    expect(step.selection.tests).not.toContain("tests/server/s.test.ts");
    expect(step.selection.tests).not.toContain("tests/a/long-name-number-0.test.ts");
  });

  it("gives the same selection the same file, and a different one another", () => {
    const a = makeSelection({ check: "unit", mode: "exact", tests: ["tests/a.test.ts"] });
    expect(makeSelection({ check: "unit", mode: "exact", tests: ["tests/a.test.ts"] }).path).toBe(a.path);
    expect(makeSelection({ check: "unit", mode: "exact", tests: ["tests/b.test.ts"] }).path).not.toBe(a.path);
  });

  it("an empty selection is a skip with its reason, never the whole suite", () => {
    const step = unit(plan(["src/a/x.ts"], [], { mode: "fast" }));
    expect(step).toMatchObject({ cmd: null, status: "skipped" });
    expect(step.reason).toMatch(/no tests listed/);
  });

  it("the fallback to the whole suite names its reason, its file count and its expected cost", () => {
    const legacy = { ...map, checks: { unit: { ...map.checks.unit, manifest: undefined } } };
    const { byFeature } = resolveChanges(["src/a/x.ts"], legacy);
    const features = [...byFeature.keys()].map((id) => legacy.features.find((f) => f.id === id));
    const p = buildPlan({ map: legacy, features, changed: ["src/a/x.ts"], mode: "fast", tracked: many, exists: () => true, platform: "linux" });
    expect(unit(p)).toMatchObject({ cmd: "vt all", fallback: { reason: "too many files for one command line", files: 400, estimatedSeconds: 37 } });
    expect(unit(p).note).toBe("whole suite: too many files for one command line (400 file(s), about 37 s)");
  });
});

describe("the manifest file", () => {
  const awkward = ["tests/a b/sp ace.test.ts", "tests/ünï/日本語.test.ts", "tests/[id]/(x)/glob*?.test.ts", "tests/one/same.test.ts", "tests/two/same.test.ts", "tests/q\"uote.test.ts"];

  it("round-trips spaces, Unicode, glob characters and a basename used in two directories", () => {
    const root = scratch();
    const sel = makeSelection({ check: "unit", mode: "exact", tests: awkward });
    writeSelection(root, sel);
    expect(readSelection(path.join(root, sel.path)).tests).toEqual(awkward);
  });

  const bad = (edit) => ({ ...makeSelection({ check: "unit", mode: "exact", tests: ["tests/a.test.ts"] }), ...edit });
  it.each([
    ["a bad version", { version: 9 }, /version/],
    ["an unknown mode", { mode: "all" }, /neither exact nor related/],
    ["an absolute path", { tests: ["/etc/x.test.ts"] }, /repo-relative/],
    ["a drive path", { tests: ["C:/x.test.ts"] }, /repo-relative/],
    ["a backslash path", { tests: ["tests\\x.test.ts"] }, /repo-relative/],
    ["a parent segment", { tests: ["tests/../x.test.ts"] }, /repo-relative/],
    ["a duplicate", { tests: ["tests/a.test.ts", "tests/a.test.ts"] }, /twice/],
    ["an empty exact selection", { tests: [] }, /empty selection/],
    ["tests that are not a list", { tests: "tests/a.test.ts" }, /not a list/],
    ["a hash that no longer matches (the file was edited)", { tests: ["tests/b.test.ts"] }, /hash/],
  ])("rejects %s", (_name, edit, pattern) => {
    expect(selectionProblems(bad(edit)).join("\n")).toMatch(pattern);
  });

  it("fails closed on a missing, truncated or non-object manifest", () => {
    const root = scratch();
    expect(() => readSelection(path.join(root, "none.json"))).toThrow(/cannot be read/);
    fs.writeFileSync(path.join(root, "cut.json"), '{"version":1,"mode":"ex');
    expect(() => readSelection(path.join(root, "cut.json"))).toThrow(/cannot be read/);
    fs.writeFileSync(path.join(root, "list.json"), "[]");
    expect(() => readSelection(path.join(root, "list.json"))).toThrow(/not an object/);
  });

  it("a step whose manifest cannot be written becomes the whole suite, with the reason", () => {
    const step = unit(plan(["src/a/x.ts"], ["tests/a/x.test.ts"], { mode: "fast" }));
    const [out] = materializeSelections([step], map, "/nowhere", () => {
      throw Object.assign(new Error("denied"), { code: "EACCES" });
    }, { exists: () => true });
    expect(out).toMatchObject({ cmd: "vt all", fallback: { reason: "the selection manifest could not be written (EACCES)" } });
    expect(out.selection).toBeUndefined();
    const written = [];
    expect(materializeSelections([step], map, "/x", (_root, sel) => written.push(sel.path), { exists: () => true })[0].cmd).toBe(step.cmd);
    expect(written).toEqual([step.selection.path]);
  });
});

describe("planned against collected (negative controls)", () => {
  const planned = ["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"];
  const ran = (files) => files.map((file) => ({ file, project: "node" }));

  it("accepts the same set", () => {
    expect(isIdentical(compareSelection(planned, ran([...planned].reverse())))).toBe(true);
  });
  it("detects a file Vitest did not run", () => {
    expect(compareSelection(planned, ran(planned.slice(1)))).toMatchObject({ omitted: ["tests/a.test.ts"] });
  });
  it("detects a file nobody planned", () => {
    expect(compareSelection(planned, ran([...planned, "tests/z.test.ts"]))).toMatchObject({ unexpected: ["tests/z.test.ts"] });
  });
  it("detects a file run twice, as in two projects", () => {
    const verdict = compareSelection(planned, [...ran(planned), { file: "tests/b.test.ts", project: "dom" }]);
    expect(verdict.duplicated).toEqual(["tests/b.test.ts"]);
    expect(isIdentical(verdict)).toBe(false);
  });
  it("a manifest that drops a file is detected against the plan", () => {
    const dropped = makeSelection({ check: "unit", mode: "exact", tests: planned.slice(1) });
    expect(isIdentical(compareSelection(planned, ran(dropped.tests)))).toBe(false);
  });
  it("leaves out what is quarantined or gone from what must run", () => {
    const sel = makeSelection({ check: "unit", mode: "exact", tests: planned });
    expect(expectedFiles(sel, { exists: (f) => f !== "tests/c.test.ts", quarantined: ["tests/a.test.ts"] })).toEqual(["tests/b.test.ts"]);
  });
});

describe("tools/verify/run-vitest.mjs refuses what it cannot trust", () => {
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, "tools/verify/run-vitest.mjs"), ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, QUARANTINE: "" } });

  it("exits 2 for no manifest, a missing one and an invalid one", () => {
    const root = scratch();
    expect(run().status).toBe(2);
    expect(run(path.join(root, "none.json")).status).toBe(2);
    const sel = { ...makeSelection({ check: "unit", mode: "exact", tests: ["tests/a.test.ts"] }), tests: ["tests/b.test.ts"] };
    fs.writeFileSync(path.join(root, "bad.json"), JSON.stringify(sel));
    const out = run(path.join(root, "bad.json"));
    expect(out.status).toBe(2);
    expect(out.stderr).toMatch(/hash/);
  });
});
