import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activeSelection, makeSelection, materializeSelections, pruneSelections, writeSelection } from "../../tools/verify/selection.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

// A scratch repo (under .cache, so `vitest/node` resolves through the real node_modules) with the real runner and selection module
// copied in and a tiny vite config. Its config applies the manifest through the real `activeSelection`; SCRATCH_MODE makes it
// omit a file, run an extra one or run one twice, so the runner's own exit code is read for each defect.
const CONFIG = `import { defineConfig } from "vitest/config";
import { quarantinedFiles } from "./tools/ci/quarantine.mjs";
import { activeSelection } from "./tools/verify/selection.mjs";
const sel = activeSelection(import.meta.dirname);
const held = quarantinedFiles(import.meta.dirname);
const all = ["tests/a.test.js", "tests/b.test.js", "tests/c.test.js"];
const pick = (files) => (sel ? files.filter((file) => sel.tests.includes(file)) : files);
const project = (name, include) => ({ test: { name, include, exclude: held } });
const modes = {
  intersect: [project("p", pick(all))],
  omit: [project("p", pick(all).filter((file) => file !== "tests/b.test.js"))],
  extra: [project("p", all)],
  dup: [project("p", pick(all)), project("q", pick(["tests/a.test.js"]))],
};
export default defineConfig({ test: { projects: modes[process.env.SCRATCH_MODE ?? "intersect"] } });
`;

let scratch;
beforeAll(() => {
  fs.mkdirSync(path.join(ROOT, ".cache"), { recursive: true }); // a fresh CI checkout has no .cache yet
  scratch = fs.mkdtempSync(path.join(ROOT, ".cache", "rv-"));
  for (const file of ["tools/verify/run-vitest.mjs", "tools/verify/selection.mjs", "tools/ci/quarantine.mjs"]) {
    fs.mkdirSync(path.dirname(path.join(scratch, file)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), path.join(scratch, file));
  }
  fs.mkdirSync(path.join(scratch, "tests"), { recursive: true });
  for (const name of ["a", "b", "c"]) fs.writeFileSync(path.join(scratch, `tests/${name}.test.js`), `import { expect, test } from "vitest";\ntest("${name}", () => expect(1).toBe(1));\n`);
  fs.writeFileSync(path.join(scratch, "vite.config.mjs"), CONFIG);
});
afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

const quarantine = (...files) => fs.writeFileSync(path.join(scratch, "tests/quarantine.json"), JSON.stringify(Object.fromEntries(files.map((file) => [file, { issue: 1, owner: "x", until: "2999-01-01" }]))));
const run = (tests, mode = "intersect") => {
  const sel = makeSelection({ check: "unit", mode: "exact", tests });
  const manifest = writeSelection(scratch, sel);
  const report = path.join(scratch, "report.json");
  fs.rmSync(report, { force: true });
  const out = spawnSync(process.execPath, [path.join(scratch, "tools/verify/run-vitest.mjs"), manifest, "--report", report], { cwd: scratch, encoding: "utf8", env: { ...process.env, SCRATCH_MODE: mode, VERIFY_UNIT_MANIFEST: "", QUARANTINE: "" } });
  return { ...out, report: fs.existsSync(report) ? JSON.parse(fs.readFileSync(report, "utf8")) : null };
};

describe("run-vitest.mjs against real Vitest, in a scratch repo", () => {
  it("exits 0 and runs exactly the selection", () => {
    quarantine();
    const out = run(["tests/a.test.js", "tests/c.test.js"]);
    expect(out.status).toBe(0);
    expect(out.report.ran.map((r) => r.file).sort()).toEqual(["tests/a.test.js", "tests/c.test.js"]);
  }, 60_000);

  it("exits 1 when a selected file was not run (omitted)", () => {
    quarantine();
    const out = run(["tests/a.test.js", "tests/b.test.js"], "omit");
    expect(out.status).toBe(1);
    expect(out.stderr).toMatch(/omitted: tests\/b\.test\.js/);
  }, 60_000);

  it("exits 1 when a file nobody selected was run (unexpected)", () => {
    quarantine();
    const out = run(["tests/a.test.js"], "extra");
    expect(out.status).toBe(1);
    expect(out.stderr).toMatch(/unexpected: tests\/b\.test\.js/);
  }, 60_000);

  it("exits 1 when a file ran twice, in two projects (duplicated)", () => {
    quarantine();
    const out = run(["tests/a.test.js"], "dup");
    expect(out.status).toBe(1);
    expect(out.stderr).toMatch(/duplicated: tests\/a\.test\.js/);
  }, 60_000);

  it("leaves a quarantined file out without calling it omitted", () => {
    quarantine("tests/b.test.js");
    const out = run(["tests/a.test.js", "tests/b.test.js"]);
    expect(out.status).toBe(0);
    expect(out.report.ran.map((r) => r.file)).toEqual(["tests/a.test.js"]);
  }, 60_000);

  it("exits 3, not 0, when every selected file is quarantined: nothing to run", () => {
    quarantine("tests/b.test.js");
    const out = run(["tests/b.test.js"]);
    expect(out.status).toBe(3);
    expect(out.stderr).toMatch(/nothing to run/);
  }, 60_000);
});

describe("what verify does with a selection that has nothing to run", () => {
  const step = { id: "unit", cmd: "node run.mjs m.json", selection: makeSelection({ check: "unit", mode: "exact", tests: ["tests/a.test.ts"] }) };
  it("plans a skip with the reason instead of a passing run", () => {
    const [out] = materializeSelections([step], { checks: { unit: {} } }, "/nowhere", () => {}, { exists: () => true, quarantined: ["tests/a.test.ts"] });
    expect(out).toMatchObject({ cmd: null, status: "skipped", reason: "nothing to run: every selected test is quarantined or gone" });
    const gone = materializeSelections([step], { checks: { unit: {} } }, "/nowhere", () => {}, { exists: () => false })[0];
    expect(gone.status).toBe("skipped");
  });
  it("still writes and runs a selection that has tests left", () => {
    const wrote = [];
    const [out] = materializeSelections([step], { checks: { unit: {} } }, "/x", (_root, sel) => wrote.push(sel.path), { exists: () => true, quarantined: [] });
    expect(out.cmd).toBe(step.cmd);
    expect(wrote).toHaveLength(1);
  });
});

describe("a manifest in the environment", () => {
  it("is ignored with a loud warning unless run-vitest set it for this process", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "act-"));
    try {
      const file = writeSelection(dir, makeSelection({ check: "unit", mode: "exact", tests: ["tests/a.test.ts"] }));
      const warned = [];
      expect(activeSelection(dir, { VERIFY_UNIT_MANIFEST: file }, 42, (text) => warned.push(text))).toBeNull();
      expect(warned.join("")).toMatch(/IGNORED/);
      expect(activeSelection(dir, { VERIFY_UNIT_MANIFEST: file, VERIFY_UNIT_RUN: "41" }, 42, (text) => warned.push(text))).toBeNull();
      expect(activeSelection(dir, { VERIFY_UNIT_MANIFEST: file, VERIFY_UNIT_RUN: "42" }, 42).tests).toEqual(["tests/a.test.ts"]);
      expect(activeSelection(dir, {}, 42)).toBeNull();
      expect(() => activeSelection(dir, { VERIFY_UNIT_MANIFEST: path.join(dir, "none.json"), VERIFY_UNIT_RUN: "42" }, 42)).toThrow(/cannot be read/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("writing a manifest", () => {
  const sel = makeSelection({ check: "unit", mode: "exact", tests: ["tests/a.test.ts", "tests/b.test.ts"] });
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "write-"));

  it("leaves no temp file, replaces a damaged one and accepts an identical one already there", () => {
    const d = dir();
    try {
      const file = path.join(d, sel.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '{"truncated');
      writeSelection(d, sel);
      expect(JSON.parse(fs.readFileSync(file, "utf8")).hash).toBe(sel.hash);
      writeSelection(d, sel);
      expect(fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    } finally {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it("keeps the manifest it reuses when that file is three days old (the next day's rerun of the same change)", () => {
    const d = dir();
    try {
      const file = path.join(d, sel.path);
      writeSelection(d, sel);
      const threeDays = new Date(Date.now() - 3 * 24 * 3600 * 1000);
      fs.utimesSync(file, threeDays, threeDays);
      writeSelection(d, sel);
      expect(fs.existsSync(file)).toBe(true);
      expect(Date.now() - fs.statSync(file).mtimeMs).toBeLessThan(60_000);
    } finally {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it("removes manifests older than a day and keeps newer ones", () => {
    const d = dir();
    try {
      const old = path.join(d, "selection-unit-old.json");
      const fresh = path.join(d, "selection-unit-new.json");
      const other = path.join(d, "keep.json");
      for (const file of [old, fresh, other]) fs.writeFileSync(file, "{}");
      const twoDays = new Date(Date.now() - 2 * 24 * 3600 * 1000);
      for (const file of [old, other]) fs.utimesSync(file, twoDays, twoDays);
      pruneSelections(d);
      expect(fs.existsSync(old)).toBe(false);
      expect(fs.existsSync(fresh)).toBe(true);
      expect(fs.existsSync(other)).toBe(true);
    } finally {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });
});
