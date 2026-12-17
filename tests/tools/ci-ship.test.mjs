import { describe, expect, it } from "vitest";
import { ciState, gateFor, mergeSteps, parseArgs, statusDescription, waitForCi } from "../../tools/ship.mjs";

const current = { head: "abc123", tree: "t1" };
const record = (over = {}) => ({
  ...current,
  schema: 2,
  expected: ["lint", "unit"],
  problems: [],
  mode: "default",
  base: "origin/main",
  browser: true,
  exit: 0,
  checks: [
    { id: "lint", status: "passed", ms: 1000 },
    { id: "unit", status: "passed", ms: 24400 },
    { id: "lab", status: "skipped", ms: 0, planned: true, reason: "no files it covers changed" },
  ],
  ...over,
});

describe("ship gate", () => {
  it("ships a passing run of exactly this commit and tree over the whole branch, or one of every check", () => {
    expect(gateFor(record(), current)).toEqual({ ok: true });
    expect(gateFor(record({ base: "main" }), current)).toEqual({ ok: true });
    expect(gateFor(record({ mode: "full", base: "the last passing verify" }), current)).toEqual({ ok: true });
    expect(gateFor(record({ mode: "full", base: null }), current)).toEqual({ ok: true });
  });

  it("refuses a run of another commit or tree, a failed run, a run of part of the branch, and one with a check not run here", () => {
    expect(gateFor(record({ head: "old" }), current).reason).toContain("stale");
    expect(gateFor(record({ tree: "dirty" }), current).reason).toContain("stale");
    expect(gateFor(record({ exit: 1 }), current).reason).toContain("fresh-fail");
    expect(gateFor(record({ base: "the last passing verify" }), current).reason).toContain("not the whole branch");
    expect(gateFor(record({ base: "HEAD~1" }), current).reason).toContain("not the whole branch");
    expect(gateFor(record({ base: undefined }), current).ok).toBe(false);
    expect(gateFor(record({ browser: false }), current).reason).toContain("skipped the browser checks");
    expect(gateFor(record({ browser: undefined }), current).ok).toBe(false);
    const notRun = record({ checks: [{ id: "cargo-app", status: "not-run", ms: 0 }] });
    expect(gateFor(notRun, current).reason).toBe("not run here: cargo-app");
    expect(gateFor(null, current).ok).toBe(false);
  });

  // F-010: a run whose result set is not provably complete never ships, whatever its exit says. Each refused record has a
  // twin differing in one field that ships (the first test), so the gate is not just refusing everything.
  it.each([
    ["an incomplete check", { checks: [{ id: "lint", status: "passed", ms: 1 }, { id: "unit", status: "incomplete", ms: 0 }] }, "incomplete"],
    ["an unplanned skip beside exit 0 (a lane step that never reported)", { checks: [{ id: "lint", status: "passed", ms: 1 }, { id: "unit", status: "skipped", ms: 0 }] }, "skipped"],
    ["a duplicate result", { checks: [{ id: "lint", status: "passed", ms: 1 }, { id: "unit", status: "passed", ms: 1 }, { id: "unit", status: "passed", ms: 1 }] }, "duplicate"],
    ["an expected check with no result", { checks: [{ id: "lint", status: "passed", ms: 1 }] }, "unit"],
    ["recorded problems", { problems: ["lane worker exited 1"] }, "problem"],
    ["a record from before the result contract", { schema: undefined }, "stale"],
  ])("refuses a record with %s", (_name, over, word) => {
    const gate = gateFor(record(over), current);
    expect(gate.ok).toBe(false);
    expect(gate.reason).toContain(word);
  });
});

describe("ship waits for the PR's CI", () => {
  const ci = (over = {}) => ({ event: "pull_request", status: "completed", conclusion: "success", created_at: "2026-12-17T10:00:00Z", html_url: "u1", ...over });
  const running = ci({ status: "in_progress", conclusion: null });

  it("reads the newest pull-request run only, never a push's or one before a cancelled one", () => {
    expect(ciState([])).toEqual({ state: "none" });
    expect(ciState([ci({ event: "push" })])).toEqual({ state: "none" });
    expect(ciState([ci()]).state).toBe("passed");
    expect(ciState([ci(), ci({ conclusion: "failure", created_at: "2026-12-17T11:00:00Z", html_url: "u2" })])).toEqual({ state: "failed", url: "u2" });
    expect(ciState([ci(), ci({ status: "queued", conclusion: null, created_at: "2026-12-17T11:00:00Z" })]).state).toBe("running");
    expect(ciState([ci(), ci({ conclusion: "cancelled", created_at: "2026-12-17T11:00:00Z" })]).state).toBe("none");
    expect(ciState([ci({ conclusion: "cancelled" }), ci({ created_at: "2026-12-17T11:00:00Z" })]).state).toBe("passed");
    expect(ciState([ci({ conclusion: "timed_out" })]).state).toBe("failed");
  });

  /** `waitForCi` over a list of answers (the last one repeats), on a clock its sleeps move. */
  const wait = (...answers) => {
    let at = 0;
    let asked = 0;
    const result = () => waitForCi(() => answers[Math.min(asked++, answers.length - 1)], { now: () => at, sleep: (ms) => { at += ms; }, log: () => {} });
    return { result, minutes: () => at / 60_000, asked: () => asked };
  };

  it("returns only once the run has passed", () => {
    const late = wait([], [running], [running], [ci()]);
    expect(late.result().state).toBe("passed");
    expect(late.asked()).toBe(4);
  });

  it("throws on a failed run, on one that never starts and on one that never ends", () => {
    expect(wait([running], [ci({ conclusion: "failure" })]).result).toThrow("CI failed, so nothing was merged: u1");
    const none = wait([]);
    expect(none.result).toThrow("no CI run of this commit was started");
    expect(none.minutes()).toBe(5);
    const stuck = wait([running]);
    expect(stuck.result).toThrow("still running after 60 minutes");
    expect(stuck.minutes()).toBe(60);
  });
});

describe("ship status and arguments", () => {
  it("describes the run in GitHub's 140 characters", () => {
    expect(statusDescription(record())).toBe("verify passed here on the whole branch: 2 checks in 25 s");
  });

  it("reads --title, --body-file, --no-merge and --local-ci, and refuses anything else", () => {
    expect(parseArgs(["--title", "feat: x", "--body-file", "b.md", "--no-merge"])).toEqual({ title: "feat: x", bodyFile: "b.md", merge: false, localCi: false });
    expect(parseArgs([])).toEqual({ title: null, bodyFile: null, merge: true, localCi: false });
    expect(parseArgs(["--local-ci"]).localCi).toBe(true);
    expect(() => parseArgs(["--title"])).toThrow("incomplete");
    expect(() => parseArgs(["--force"])).toThrow("unknown");
  });
});

describe("merging", () => {
  const pr = { pr: "7", sha: "abc123", repo: "o/r", branch: "fix/a" };

  it("lets gh remove the branch in the main checkout", () => {
    expect(mergeSteps({ ...pr, worktree: false })).toEqual([["pr", "merge", "7", "--squash", "--match-head-commit", "abc123", "--delete-branch"]]);
  });

  it("merges first in a worktree, then removes the branch on GitHub without switching to main", () => {
    expect(mergeSteps({ ...pr, worktree: true })).toEqual([
      ["pr", "merge", "7", "--squash", "--match-head-commit", "abc123"],
      ["api", "-X", "DELETE", "repos/o/r/git/refs/heads/fix/a"],
    ]);
  });
});
