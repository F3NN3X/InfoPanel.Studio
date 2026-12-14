import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// F-010 (review R4): the real tools/verify.mjs, end to end, in a scratch git repo with a lane that is sabotaged the way a
// crashed worker is: .cache/verify/lane.log is a directory, so the worker dies before it writes one result. Each reverted
// piece of wiring (the lane settling, okHeadAfter, checkedFreshness) is applied to a copy of the tools and must make the
// scenario's guarantee fail, so these tests cannot pass with the wiring gone.

const REAL_TOOLS = path.resolve("tools");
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
