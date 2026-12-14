import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// F-010 (review R4): the real tools/verify.mjs, end to end, in a scratch git repo with a lane that is sabotaged the way a
// crashed worker is: .cache/verify/lane.log is a directory, so the worker dies before it writes one result. Each reverted
// piece of wiring (the lane settling, okHeadAfter, checkedFreshness) is applied to a copy of the tools and must make the
// scenario's guarantee fail, so these tests cannot pass with the wiring gone.

// VERIFY_MAIN_TOOLS points the suite at a mutated copy of tools/ (the mutation runs in evidence/mutation-R4.log); unset, the real ones.
const REAL_TOOLS = path.resolve(process.env.VERIFY_MAIN_TOOLS ?? "tools");
const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const check = (extra = {}) => ({ cmd: "node -e 0", ...extra });

function scratchRepo(mutate = () => {}, laneCmd = "node -e 0") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-main-"));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
  fs.cpSync(REAL_TOOLS, path.join(dir, "tools"), { recursive: true });
  mutate((file, from, to) => {
    const target = path.join(dir, "tools", file);
    const text = fs.readFileSync(target, "utf8");
    if (!text.includes(from)) throw new Error(`mutation target missing in ${file}: ${from}`);
    fs.writeFileSync(target, text.replace(from, to));
  });
  fs.writeFileSync(
    path.join(dir, "tests/feature-map.json"),
    JSON.stringify({ version: 1, checks: { a: check(), l1: check({ lane: "cargo", cmd: laneCmd }), l2: check({ lane: "cargo", needs: ["l1"] }) }, features: [{ id: "f", paths: ["src/**"], tests: [], checks: ["a", "l1", "l2"] }] }),
  );
  fs.writeFileSync(path.join(dir, ".gitignore"), ".cache/\n");
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" }).toString().trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.invalid");
  git("config", "user.name", "t");
  git("add", "-A");
  git("commit", "-qm", "base");
  fs.mkdirSync(path.join(dir, "src"));
  return { dir, git };
}

const verify = (dir, ...args) => spawnSync(process.execPath, ["tools/verify.mjs", ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, CI: "", VERIFY_BROWSER: "" } });
const record = (dir) => JSON.parse(fs.readFileSync(path.join(dir, ".cache/verify/last.json"), "utf8"));
const statusesOf = (rec) => Object.fromEntries(rec.checks.map((c) => [c.id, c.status]));
const sabotage = (dir) => {
  fs.rmSync(path.join(dir, ".cache/verify/lane.log"), { force: true });
  fs.mkdirSync(path.join(dir, ".cache/verify/lane.log"), { recursive: true });
};

/** Pass once, then change something, break the lane and run again. Returns what the second run left behind. */
function scenario(mutate) {
  const { dir, git } = scratchRepo(mutate);
  fs.writeFileSync(path.join(dir, "src/x.txt"), "x");
  const first = verify(dir);
  const firstRecord = record(dir);
  git("add", "-A");
  git("commit", "-qm", "second");
  fs.writeFileSync(path.join(dir, "src/y.txt"), "y");
  sabotage(dir);
  const second = verify(dir);
  const fresh = verify(dir, "--check-fresh");
  const after = record(dir);
  return { first, firstRecord, second, after, fresh, okHeadHeld: after.okHead === firstRecord.okHead, statuses: statusesOf(after) };
}

describe("the real verify.mjs with a sabotaged cargo lane", () => {
  it("passes when the lane works, records schema 2 and reads fresh-pass (control)", () => {
    const { dir } = scratchRepo();
    fs.writeFileSync(path.join(dir, "src/x.txt"), "x");
    const run = verify(dir);
    expect(run.status).toBe(0);
    const rec = record(dir);
    expect(rec).toMatchObject({ schema: 2, exit: 0, problems: [], expected: ["a", "l1", "l2"] });
    expect(rec.okHead).toBe(rec.head);
    const fresh = verify(dir, "--check-fresh");
    expect(fresh.status).toBe(0);
    expect(fresh.stdout).toContain("fresh-pass");
  });

  it("exits 1, leaves okHead where it was and is never fresh-pass when the lane worker dies", () => {
    const seen = scenario();
    expect(seen.first.status).toBe(0);
    expect(seen.second.status).toBe(1);
    expect(seen.second.stderr).toContain("INCOMPLETE");
    expect(seen.statuses).toEqual({ a: "passed", l1: "incomplete", l2: "incomplete" });
    expect(seen.after.exit).toBe(1);
    expect(seen.okHeadHeld).toBe(true);
    expect(seen.fresh.status).not.toBe(0);
    expect(seen.fresh.stdout).not.toContain("fresh-pass");
  });

  it("cannot be satisfied by --allow-incomplete or --keep-going", () => {
    const { dir } = scratchRepo();
    fs.writeFileSync(path.join(dir, "src/x.txt"), "x");
    sabotage(dir);
    expect(verify(dir, "--allow-incomplete", "--keep-going").status).toBe(1);
  });

  describe("negative controls: the guarantee fails when the wiring is reverted", () => {
    const holds = (seen) => seen.second.status === 1 && seen.okHeadHeld && seen.fresh.status !== 0 && !seen.fresh.stdout.includes("fresh-pass");
    const readOldWay = (patch) => {
      patch("verify/results.mjs", 'return incomplete(id, "no result from the lane");', 'return { id, status: "skipped", ms: 0, planned: true };');
      patch("verify/results.mjs", "return code === EXIT.ok && problems.length ? EXIT.failed : code;", "return code;");
    };

    it("holds with the real tools (control)", () => {
      expect(holds(scenario())).toBe(true);
    });

    it("breaks when the lane is read the old way (no problems, absent results are skipped)", () => {
      const seen = scenario(readOldWay);
      expect(seen.second.status).toBe(0);
      expect(holds(seen)).toBe(false);
    });

    it("breaks when okHeadAfter always advances", () => {
      const seen = scenario((patch) => patch("verify/record.mjs", "export const okHeadAfter = (previous, ran) =>", "export const okHeadAfter = (previous, ran) => ran.head ?? previous;\nconst unusedOkHeadAfter = (previous, ran) =>"));
      expect(seen.okHeadHeld).toBe(false);
      expect(holds(seen)).toBe(false);
    });

    it("breaks when the old lane reading is combined with the old freshness and okHead (fresh-pass again)", () => {
      const seen = scenario((patch) => {
        readOldWay(patch);
        patch("verify/record.mjs", 'return state === "fresh-pass" && !validateRecord(record).ok ? "stale" : state;', "return state;");
        patch("verify/record.mjs", "export const okHeadAfter = (previous, ran) =>", "export const okHeadAfter = (previous, ran) => nextOkHead(previous, ran);\nconst unusedOkHeadAfter = (previous, ran) =>");
      });
      expect(seen.fresh.stdout).toContain("fresh-pass");
      expect(holds(seen)).toBe(false);
    });
  });
});

describe("a failed need under --keep-going", () => {
  it("skips the dependent lane step, fails the run, and leaves the record valid", () => {
    const { dir } = scratchRepo(undefined, "node -e process.exit(1)");
    fs.writeFileSync(path.join(dir, "src/x.txt"), "x");
    const run = verify(dir, "--keep-going");
    expect(run.status).toBe(1);
    expect(statusesOf(record(dir))).toEqual({ a: "passed", l1: "failed", l2: "skipped" });
    expect(run.stderr).not.toContain("INCOMPLETE");
    expect(record(dir).problems).toEqual([]);
  });
});

// Fix round 2 (R4): one end-to-end case for each piece of verify.mjs's own wiring, so that reverting it fails a test.
describe("verify.mjs's own wiring, case by case", () => {
  /** A scratch repo with these checks (name to check) all in one feature, and one change so the feature is selected. */
  function repoWith(checks) {
    const { dir, git } = scratchRepo();
    fs.writeFileSync(path.join(dir, "tests/feature-map.json"), JSON.stringify({ version: 1, checks, features: [{ id: "f", paths: ["src/**"], tests: [], checks: Object.keys(checks) }] }));
    git("add", "-A");
    git("commit", "-qm", "map");
    fs.writeFileSync(path.join(dir, "src/x.txt"), "x");
    return { dir, git };
  }
  const failing = "node -e process.exit(1)";

  it("--check-fresh reads a record with no schema (an exit-0 run from before the contract) as stale, not fresh-pass", () => {
    const { dir } = repoWith({ a: check() });
    expect(verify(dir).status).toBe(0);
    const rec = record(dir);
    const { schema, expected, problems, ...legacy } = rec;
    fs.writeFileSync(path.join(dir, ".cache/verify/last.json"), JSON.stringify(legacy));
    const fresh = verify(dir, "--check-fresh");
    expect(fresh.status).toBe(4);
    expect(fresh.stdout).toContain("stale");
    expect(fresh.stdout).not.toContain("fresh-pass");
  });

  it("a main-line failure that stops a running lane leaves its steps skipped (stopped), not incomplete", () => {
    const { dir } = repoWith({ a: check({ cmd: failing }), l1: check({ lane: "cargo", cmd: 'node -e "setTimeout(() => {}, 30000)"' }), l2: check({ lane: "cargo" }) });
    const run = verify(dir);
    expect(run.status).toBe(1);
    const rec = record(dir);
    expect(statusesOf(rec)).toEqual({ a: "failed", l1: "skipped", l2: "skipped" });
    expect(rec.problems).toEqual([]);
    expect(run.stderr).not.toContain("INCOMPLETE");
  });

  it("when a check the lane waits for fails, the lane never starts and its steps are skipped (stopped), not incomplete", () => {
    const { dir } = repoWith({ s: check({ cmd: failing }), l1: check({ lane: "cargo", after: ["s"] }), l2: check({ lane: "cargo" }) });
    const run = verify(dir);
    expect(run.status).toBe(1);
    const rec = record(dir);
    expect(statusesOf(rec)).toEqual({ s: "failed", l1: "skipped", l2: "skipped" });
    expect(rec.problems).toEqual([]);
    expect(run.stderr).not.toContain("INCOMPLETE");
  });

  it("a main-line check that needs a failed check is skipped and not run, even when keeping going", () => {
    const marker = path.join(os.tmpdir(), `verify-main-ran-${process.pid}-${Date.now()}`);
    const { dir } = repoWith({ m1: check({ cmd: failing }), m2: check({ needs: ["m1"], cmd: `node -e "require('fs').writeFileSync(process.argv[1], 'ran')" ${JSON.stringify(marker)}` }), m3: check() });
    try {
      const run = verify(dir, "--keep-going");
      expect(run.status).toBe(1);
      const rec = record(dir);
      expect(statusesOf(rec)).toEqual({ m1: "failed", m2: "skipped", m3: "passed" });
      expect(rec.checks.find((c) => c.id === "m2").reason).toContain("needs m1");
      expect(fs.existsSync(marker)).toBe(false);
      expect(rec.problems).toEqual([]);
    } finally {
      fs.rmSync(marker, { force: true });
    }
  });

  it("lists a step with no command as a planned skip, so the record stays valid and the run proves its commit", () => {
    const { dir } = repoWith({ a: check(), p: { cmd: "node -e 0 {files}", files: ["docs/**"] } });
    expect(verify(dir).status).toBe(0);
    const rec = record(dir);
    expect(rec.checks.find((c) => c.id === "p")).toMatchObject({ status: "skipped", planned: true });
    expect(rec.expected).toEqual(["a"]);
    expect(rec.okHead).toBe(rec.head);
    expect(verify(dir, "--check-fresh").stdout).toContain("fresh-pass");
  });

  it("does not carry the okHead of a schema-1 record into a run that proves nothing (R1)", () => {
    const { dir, git } = repoWith({ a: check({ cmd: failing }) });
    fs.mkdirSync(path.join(dir, ".cache/verify"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".cache/verify/last.json"), JSON.stringify({ head: "x", tree: "y", exit: 0, mode: "default", base: "origin/main", checks: [], okHead: git("rev-parse", "HEAD") }));
    expect(verify(dir).status).toBe(1);
    expect(record(dir)).toMatchObject({ schema: 2, okHead: null });
  });
});
