import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extraCommandsOf, partitionFor, shardCommands } from "../../tools/ci/run-commands.mjs";
import { casesOf, compareUnion, partition, planShard, ranShortfall, resolveWeights, selectedBy, testListText, weightsFromReport } from "../../tools/ci/e2e-shards.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const test = (file, ...titlePath) => ({ file: `tests/e2e/${file}`, titlePath, key: `tests/e2e/${file}›${titlePath.join("›")}` });
const many = (file, titles) => titles.map((t) => test(file, t));
const weights = (extra = {}) => resolveWeights({ defaultCaseSeconds: 3, extras: { "one-editor": 15, overflow: 124, other: 60 }, splittable: ["tests/e2e/big.spec.ts"], files: { "tests/e2e/big.spec.ts": 300, "tests/e2e/a.spec.ts": 40, "tests/e2e/b.spec.ts": 30, "tests/e2e/gone.spec.ts": 99 }, cases: {}, os: {}, ...extra }, "linux");
const discovery = () => [...many("big.spec.ts", ["p1", "p2", "p3", "p4", "p5", "p6"]), ...many("a.spec.ts", ["x", "y"]), ...many("b.spec.ts", ["z"]), test("serial.spec.ts", "describe", "one"), test("serial.spec.ts", "describe", "two")];
const selections = (cases, shards) => shards.map((shard) => selectedBy(shard.items, cases));

describe("the e2e partition (F-024)", () => {
  it("is disjoint and its union is exactly the discovery, whatever n", () => {
    const cases = discovery();
    for (const n of [1, 2, 3, 5]) {
      const { shards } = partition({ cases, weights: weights(), n });
      expect(compareUnion(cases, selections(cases, shards))).toEqual({ missing: [], extra: [], repeated: [] });
    }
  });

  it("is the same answer for the same discovery in any order", () => {
    const a = partition({ cases: discovery(), weights: weights(), n: 3 }).shards.map((s) => s.items.map((i) => i.id));
    const b = partition({ cases: discovery().reverse(), weights: weights(), n: 3 }).shards.map((s) => s.items.map((i) => i.id));
    expect(b).toEqual(a);
  });

  it("splits only a splittable file, test by test, and keeps every other file whole", () => {
    const { shards } = partition({ cases: discovery(), weights: weights(), n: 3 });
    const items = shards.flatMap((s) => s.items);
    expect(items.filter((i) => i.file === "tests/e2e/big.spec.ts")).toHaveLength(6);
    expect(items.filter((i) => i.file === "tests/e2e/serial.spec.ts")).toHaveLength(1);
    expect(new Set(shards.flatMap((s, i) => s.items.filter((x) => x.file.endsWith("big.spec.ts")).map(() => i))).size).toBeGreaterThan(1);
  });

  it("balances better than whole files, which cannot go below the biggest file", () => {
    const cases = discovery();
    const whole = partition({ cases, weights: weights({ splittable: [] }), n: 3 });
    const split = partition({ cases, weights: weights(), n: 3 });
    expect(Math.max(...whole.shards.map((s) => s.load))).toBeGreaterThanOrEqual(300);
    expect(Math.max(...split.shards.map((s) => s.load))).toBeLessThan(150);
  });

  it("puts the extras on the lightest shard, after the specs are placed", () => {
    const cases = discovery();
    const plain = partition({ cases, weights: weights(), n: 3 });
    const withExtras = partition({ cases, extras: [{ id: "overflow", kind: "overflow" }, { id: "one", kind: "one-editor" }], weights: weights(), n: 3 });
    const lightest = plain.shards.reduce((best, s, i) => (s.load < plain.shards[best].load ? i : best), 0);
    const where = (id) => withExtras.shards.findIndex((s) => s.items.some((i) => i.extra === id));
    expect(where("overflow")).toBe(lightest);
    expect(withExtras.shards.reduce((sum, s) => sum + s.load, 0)).toBeCloseTo(plain.shards.reduce((sum, s) => sum + s.load, 0) + 139);
  });

  it("schedules a spec and a test the weights do not know, at the default weight", () => {
    const cases = [...discovery(), test("brand-new.spec.ts", "a"), test("brand-new.spec.ts", "b"), test("big.spec.ts", "p7-new")];
    const { shards } = partition({ cases, weights: weights(), n: 3 });
    expect(compareUnion(cases, selections(cases, shards))).toEqual({ missing: [], extra: [], repeated: [] });
    expect(shards.flatMap((s) => s.items).find((i) => i.file.endsWith("brand-new.spec.ts")).weight).toBe(6);
  });

  it("ignores a weight for a spec that was deleted or renamed, and says which", () => {
    const { shards, stale } = partition({ cases: discovery(), weights: weights(), n: 3 });
    expect(stale).toEqual(["tests/e2e/gone.spec.ts"]);
    expect(shards.flatMap((s) => s.items).some((i) => i.file.includes("gone"))).toBe(false);
  });

  it("lists a file whose titles hold the delimiter whole, and refuses to split one that is splittable", () => {
    const odd = [test("a.spec.ts", "Template looks › Paper"), test("a.spec.ts", "plain")];
    const { shards } = partition({ cases: odd, weights: weights(), n: 2 });
    expect(testListText(shards.flatMap((s) => s.items))).toBe("[e2e] › tests/e2e/a.spec.ts\n");
    expect(() => partition({ cases: [test("big.spec.ts", "a › b")], weights: weights(), n: 2 })).toThrow(/cannot be listed one by one/);
  });

  it("an OS's weights lay over the shared ones", () => {
    const w = resolveWeights({ defaultCaseSeconds: 3, extras: { overflow: 124 }, files: { f: 1, g: 2 }, cases: {}, os: { windows: { files: { f: 50 }, extras: { overflow: 200 } } } }, "windows");
    expect(w).toMatchObject({ files: { f: 50, g: 2 }, extras: { overflow: 200 } });
    expect(resolveWeights({ files: { f: 1 }, os: { windows: { files: { f: 50 } } } }, "linux").files).toEqual({ f: 1 });
  });

  it("the checked-in weights name only a splittable file's tests under cases, and the file is a real spec", () => {
    const file = JSON.parse(fs.readFileSync(path.join(ROOT, "tools/ci/e2e-weights.json"), "utf8"));
    expect(file.splittable.length).toBeGreaterThan(0);
    for (const spec of file.splittable) expect(fs.existsSync(path.join(ROOT, spec))).toBe(true);
    for (const key of Object.keys(file.cases)) expect(file.splittable.some((spec) => key.startsWith(`${spec}›`))).toBe(true);
    expect(Object.keys(file.os).sort()).toEqual(["linux", "windows"]);
  });
});

describe("the test list Playwright reads", () => {
  it("writes whole files and single tests, with describe titles as a path", () => {
    const { shards } = partition({ cases: discovery(), weights: weights(), n: 1 });
    const text = testListText(shards[0].items);
    expect(text).toContain("[e2e] › tests/e2e/serial.spec.ts\n");
    expect(text).toContain("[e2e] › tests/e2e/big.spec.ts › p3\n");
    expect(text.endsWith("\n")).toBe(true);
  });

  it("selects a describe's tests by title prefix, as Playwright does", () => {
    const cases = [test("s.spec.ts", "d", "one"), test("s.spec.ts", "d", "two"), test("s.spec.ts", "e", "one")];
    expect(selectedBy([{ file: "tests/e2e/s.spec.ts", titlePath: ["d"] }], cases)).toHaveLength(2);
    expect(selectedBy([{ file: "tests/e2e/s.spec.ts" }], cases)).toHaveLength(3);
  });

  it("reads a JSON report with nested describes", () => {
    const report = { suites: [{ title: "tests\\e2e\\s.spec.ts", file: "tests/e2e/s.spec.ts", suites: [{ title: "d", file: "tests/e2e/s.spec.ts", specs: [{ title: "one", file: "tests/e2e/s.spec.ts", tests: [{ results: [{ duration: 1500 }, { duration: 500 }] }] }] }], specs: [{ title: "top", file: "tests/e2e/s.spec.ts", tests: [{ results: [{ duration: 1000 }] }] }] }] };
    expect(casesOf(report).map((c) => c.titlePath)).toEqual([["top"], ["d", "one"]]);
    expect(weightsFromReport(report, ["tests/e2e/s.spec.ts"])).toEqual({ files: { "tests/e2e/s.spec.ts": 3 }, cases: { "tests/e2e/s.spec.ts›top": 1, "tests/e2e/s.spec.ts›d›one": 2 } });
  });
});

/** Playwright's reading of a list file (file, then a title prefix), for a plan to check against without running Playwright. */
const listedByLines = (file) => {
  const rows = fs.readFileSync(file, "utf8").trim().split("\n").map((line) => line.split(" › ").slice(1));
  return discovery().filter((c) => rows.some(([f, ...titles]) => f === c.file && titles.every((title, i) => c.titlePath[i] === title))).length;
};

describe("a shard job's commands", () => {
  const plan = ["npm run test:e2e", "npm run test:one-editor", "node tools/qa/overflow.mjs"];

  it("runs the whole-suite e2e command with --test-list and each extra in the part the partition gave it", () => {
    const partitionOf = { testList: ".cache/e2e-shard.txt", extraShard: (command) => (command.includes("overflow") ? 3 : 2) };
    expect(shardCommands(plan, "1/3", partitionOf)).toEqual(["npm run test:e2e -- --test-list .cache/e2e-shard.txt --reporter=list,json"]);
    expect(shardCommands(plan, "2/3", partitionOf)).toEqual(["npm run test:e2e -- --test-list .cache/e2e-shard.txt --reporter=list,json", "npm run test:one-editor"]);
    expect(shardCommands(plan, "3/3", partitionOf)).toEqual(["npm run test:e2e -- --test-list .cache/e2e-shard.txt --reporter=list,json", "node tools/qa/overflow.mjs"]);
    expect(shardCommands(["npx playwright test --project=e2e"], "1/3", { testList: "f", extraShard: () => 1 })).toEqual(["npx playwright test --project=e2e --test-list f --reporter=list,json"]);
  });

  it("omits the e2e command for a part that has no test, and keeps --shard for a command with its own arguments", () => {
    expect(shardCommands(plan, "1/3", { testList: null, extraShard: () => 1 })).toEqual(["npm run test:one-editor", "node tools/qa/overflow.mjs"]);
    expect(shardCommands(["npx playwright test --project=e2e tests/e2e/a.spec.ts"], "2/3", { testList: "f", extraShard: () => 1 })).toEqual(["npx playwright test --project=e2e tests/e2e/a.spec.ts --shard=2/3"]);
  });

  it("without a partition it is the old split: --shard, extras in part 1", () => {
    expect(shardCommands(plan, "1/3")).toEqual(["npm run test:e2e -- --shard=1/3", "npm run test:one-editor", "node tools/qa/overflow.mjs"]);
    expect(extraCommandsOf(plan)).toEqual(plan.slice(1));
  });

  it("planShard writes this part's list and tells every extra where it runs, over a fake discovery", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shards-"));
    dirs.push(dir);
    const out = path.join(dir, "list.txt");
    const run = (i) => planShard({ shard: `${i}/3`, extraCommands: plan.slice(1), discover: discovery, weights, out: path.join(dir, `l${i}.txt`), listCount: listedByLines });
    const parts = [1, 2, 3].map(run);
    expect(new Set(parts.map((p) => JSON.stringify(p.shards.map((s) => s.items.map((i) => i.id))))).size).toBe(1);
    expect(parts.reduce((n, p) => n + p.tests, 0)).toBe(discovery().length);
    for (const command of plan.slice(1)) expect([1, 2, 3]).toContain(parts[0].extraShard(command));
    expect(fs.readFileSync(path.join(dir, "l1.txt"), "utf8")).toMatch(/^\[e2e\] › tests\/e2e\//);
    expect(out).toBeTruthy();
  });

  it("planShard throws when discovery fails, so the caller can fall back to --shard", () => {
    expect(() => planShard({ shard: "1/3", extraCommands: [], discover: () => { throw new Error("playwright --list failed"); }, weights, out: "x" })).toThrow(/list failed/);
  });
});

describe("a shard job that cannot compute the partition", () => {
  const plan = ["npm run test:e2e", "npm run test:one-editor"];
  it("fails instead of falling back to --shard, which would break the union across jobs", () => {
    const broken = () => {
      throw new Error("playwright --list failed (exit 1)");
    };
    expect(() => partitionFor(plan, "2/3", broken)).toThrow(/list failed/);
  });
  it("asks for no partition without a shard or without a whole-suite e2e command", () => {
    const never = () => {
      throw new Error("not called");
    };
    expect(partitionFor(plan, "", never)).toBeNull();
    expect(partitionFor(["npx playwright test --project=e2e tests/e2e/a.spec.ts", "npm run test:one-editor"], "2/3", never)).toBeNull();
  });
  it("hands back what the planner computed", () => {
    expect(partitionFor(plan, "1/3", (args) => ({ planned: args }))).toMatchObject({ planned: { shard: "1/3", extraCommands: ["npm run test:one-editor"] } });
  });
});

describe("a shard that runs less than it planned", () => {
  const fake = () => [...many("a.spec.ts", ["x", "y"]), ...many("b.spec.ts", ["z"])];
  const plan = (listCount) => planShard({ shard: "1/1", extraCommands: [], discover: fake, weights, out: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "short-")), "l.txt"), listCount });

  it("fails before running when Playwright lists fewer tests than planned", () => {
    expect(() => plan(() => 2)).toThrow(/lists 2 test\(s\) for this part, the partition planned 3/);
  });
  it("fails on an empty list, and passes when the counts agree", () => {
    expect(() => plan(() => 0)).toThrow(/lists 0 test\(s\)/);
    expect(plan(() => 3).tests).toBe(3);
  });
  it("reads a run's JSON report: any shortfall against the plan is named", () => {
    const report = (stats) => ({ stats: { expected: 0, skipped: 0, unexpected: 0, flaky: 0, ...stats } });
    expect(ranShortfall(report({ expected: 8, skipped: 1, unexpected: 1, flaky: 1 }), 11)).toBeNull();
    expect(ranShortfall(report({ expected: 8 }), 11)).toMatch(/ran 8 test\(s\), 11 planned/);
    expect(ranShortfall(report({ expected: 12 }), 11)).toMatch(/ran 12 test\(s\), 11 planned/);
    expect(ranShortfall(null, 11)).toMatch(/no report/);
    expect(ranShortfall({}, 11)).toMatch(/no report/);
  });
});

describe("the --test-list format, against the installed Playwright", () => {
  // The format is Playwright's own and changes between releases. The partition was proved on 1.66 (F-024-partition.log); package.json
  // allows ^1.66.0, so a newer minor passes this test only if the format still round-trips below. Re-run `node tools/ci/e2e-shards.mjs prove 3`
  // after an upgrade.
  it("selects a whole file, a title path under a describe, and silently nothing for an unknown line", () => {
    fs.mkdirSync(path.join(ROOT, ".cache"), { recursive: true }); // a fresh CI checkout has no .cache yet
    const dir = fs.mkdtempSync(path.join(ROOT, ".cache", "tl-"));
    fs.writeFileSync(path.join(dir, "playwright.config.js"), 'export default { testDir: ".", projects: [{ name: "e2e" }] };\n');
    fs.writeFileSync(path.join(dir, "a.spec.js"), 'import { test } from "@playwright/test";\ntest("one > two", () => {});\ntest.describe("d", () => { test("x", () => {}); test("y", () => {}); });\n');
    fs.writeFileSync(path.join(dir, "b.spec.js"), 'import { test } from "@playwright/test";\ntest("only", () => {});\n');
    const count = (...lines) => {
      fs.writeFileSync(path.join(dir, "list.txt"), `${lines.join("\n")}\n`);
      const run = spawnSync(process.execPath, [path.join(ROOT, "node_modules/playwright/cli.js"), "test", "--list", "--reporter=json", "--test-list", "list.txt"], { cwd: dir, encoding: "utf8" });
      return run.status === 0 ? casesOf(JSON.parse(run.stdout)).length : `exit ${run.status}`;
    };
    try {
      expect(count("[e2e] › a.spec.js")).toBe(3);
      expect(count("[e2e] › a.spec.js › d")).toBe(2);
      expect(count("[e2e] › a.spec.js › d › x", "[e2e] › b.spec.js")).toBe(2);
      expect(count("[e2e] › a.spec.js › one > two")).toBe(1);
      expect(count("[e2e] › nosuch.spec.js")).toBe(0); // no error: why a shard checks what it lists and what it ran
      expect(JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules/playwright/package.json"), "utf8")).version).toMatch(/^1\./);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("small guarantees of the partition", () => {
  it("orders by code unit, not by the locale's collation", () => {
    const cases = [test("a.spec.ts", "t"), test("B.spec.ts", "t")];
    const { shards } = partition({ cases, weights: weights({ files: { "tests/e2e/a.spec.ts": 5, "tests/e2e/B.spec.ts": 5 } }), n: 1 });
    expect(shards[0].items.map((item) => item.file)).toEqual(["tests/e2e/B.spec.ts", "tests/e2e/a.spec.ts"]);
  });
  it("says whose numbers it uses: the shared ones (measured on Windows) until an OS has its own", () => {
    const shared = { files: { f: 1 }, source: "a local Windows run", os: { linux: {}, windows: { files: { f: 2 } } } };
    expect(resolveWeights(shared, "linux")).toMatchObject({ osSpecific: false, source: "a local Windows run" });
    expect(resolveWeights(shared, "windows").osSpecific).toBe(true);
  });
});
