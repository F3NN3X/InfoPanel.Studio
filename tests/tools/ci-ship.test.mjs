import { describe, expect, it } from "vitest";
import { gateFor, parseArgs, statusDescription } from "../../tools/ship.mjs";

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

describe("ship status and arguments", () => {
  it("describes the run in GitHub's 140 characters", () => {
    expect(statusDescription(record())).toBe("verify passed here on the whole branch: 2 checks in 25 s");
  });

  it("reads --title, --body-file and --no-merge, and refuses anything else", () => {
    expect(parseArgs(["--title", "feat: x", "--body-file", "b.md", "--no-merge"])).toEqual({ title: "feat: x", bodyFile: "b.md", merge: false });
    expect(parseArgs([])).toEqual({ title: null, bodyFile: null, merge: true });
    expect(() => parseArgs(["--title"])).toThrow("incomplete");
    expect(() => parseArgs(["--force"])).toThrow("unknown");
  });
});
