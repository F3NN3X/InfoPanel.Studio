import { describe, expect, it } from "vitest";
import { EXIT, exitCodeFor } from "../../tools/verify/plan.mjs";
import { checkedFreshness, okHeadAfter, SINCE_LAST_PASS, validateRecord } from "../../tools/verify/record.mjs";
import { reconcile, runExit, settleLane } from "../../tools/verify/results.mjs";

// F-010: a lane step with a command and no valid single result is `incomplete`, never `skipped`, and an incomplete run
// never passes, never advances okHead and is never fresh.

const TOKEN = "tok-1";
const expected = ["cargo-server", "cargo-app"];
const ok = (id) => ({ id, status: "passed", ms: 5 });
const envelope = (results, over = {}) => JSON.stringify({ version: 1, token: TOKEN, expected, results, done: true, ...over });
const clean = { code: 0, signal: null };
const settle = (over = {}) => settleLane({ token: TOKEN, expected, raw: envelope(expected.map(ok)), exit: clean, parentStopped: false, mainFailed: false, keepGoing: false, ...over });
const statuses = (settled) => settled.results.map((r) => `${r.id}:${r.status}`);

/** What verify.mjs did before: unreadable output is `[]`, an absent step is `skipped`, the exit code is ignored. */
function legacySettle(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = [];
  }
  const list = Array.isArray(parsed) ? parsed : [];
  return expected.map((id) => list.find((r) => r.id === id) ?? { id, status: "skipped", ms: 0 });
}
/** The old lane wrote a bare array; the same outcomes as the old file held. */
const bareArray = (results) => JSON.stringify(results);

describe("settling the cargo lane's results", () => {
  it("accepts a clean worker with exactly one result per expected id (control)", () => {
    const settled = settle();
    expect(statuses(settled)).toEqual(["cargo-server:passed", "cargo-app:passed"]);
    expect(settled.problems).toEqual([]);
  });

  it("reports a recorded failure as failed, and a platform no-op as not-run, without a problem", () => {
    const settled = settle({ raw: envelope([ok("cargo-server"), { id: "cargo-app", status: "not-run", ms: 0 }]) });
    expect(statuses(settled)).toEqual(["cargo-server:passed", "cargo-app:not-run"]);
    expect(settled.problems).toEqual([]);
    const failed = settle({ raw: envelope([{ id: "cargo-server", status: "failed", ms: 1 }, { id: "cargo-app", status: "skipped", ms: 0 }]) });
    expect(statuses(failed)).toEqual(["cargo-server:failed", "cargo-app:skipped"]);
    expect(failed.problems).toEqual([]);
  });

  it.each([
    ["a worker that exits non-zero without finishing", { raw: envelope([ok("cargo-server")], { done: false }), exit: { code: 1, signal: null } }],
    ["a worker killed by a signal", { raw: envelope([ok("cargo-server")], { done: false }), exit: { code: null, signal: "SIGKILL" } }],
    ["a worker that failed to spawn", { raw: null, exit: { code: null, signal: null, error: "spawn ENOENT" } }],
    ["a truncated result file", { raw: envelope(expected.map(ok)).slice(0, 40) }],
    ["an empty result file", { raw: "" }],
    ["a missing result file", { raw: null }],
    ["a result file of another run (token)", { raw: envelope(expected.map(ok), { token: "someone-else" }) }],
    ["a bare array with no done marker", { raw: bareArray(expected.map(ok)) }],
  ])("marks every unproven id incomplete for %s", (_name, over) => {
    const settled = settle(over);
    expect(settled.problems.length).toBeGreaterThan(0);
    expect(settled.results.some((r) => r.status === "incomplete")).toBe(true);
    expect(runExit(settled)).toBe(EXIT.failed);
    expect(runExit(settled, { allowIncomplete: true })).toBe(EXIT.failed);
  });

  it("fails the run for a worker that wrote every result but did not exit cleanly, or never said it was done", () => {
    for (const over of [{ exit: { code: 1, signal: null } }, { exit: { code: null, signal: "SIGKILL" } }, { raw: envelope(expected.map(ok), { done: false }) }]) {
      const settled = settle(over);
      expect(settled.problems.length).toBeGreaterThan(0);
      expect(runExit(settled)).toBe(EXIT.failed);
      expect(runExit(settled, { allowIncomplete: true })).toBe(EXIT.failed);
    }
    expect(runExit(settle())).toBe(EXIT.ok);
  });

  it("keeps real results of a crashed worker and marks only the rest incomplete", () => {
    const settled = settle({ raw: envelope([ok("cargo-server")], { done: false }), exit: { code: 1, signal: null } });
    expect(statuses(settled)).toEqual(["cargo-server:passed", "cargo-app:incomplete"]);
  });

  it("rejects a duplicate id, an unknown id and an unknown status, each as incomplete", () => {
    const dup = settle({ raw: envelope([ok("cargo-server"), ok("cargo-server"), ok("cargo-app")]) });
    expect(statuses(dup)).toEqual(["cargo-server:incomplete", "cargo-app:passed"]);
    expect(dup.problems.join(" ")).toMatch(/duplicate/);
    const unknown = settle({ raw: envelope([ok("cargo-server"), ok("cargo-app"), ok("stub-desktop")]) });
    expect(unknown.problems.join(" ")).toMatch(/unknown.*stub-desktop/);
    expect(runExit(unknown)).toBe(EXIT.failed);
    const odd = settle({ raw: envelope([ok("cargo-server"), { id: "cargo-app", status: "maybe", ms: 0 }]) });
    expect(statuses(odd)).toEqual(["cargo-server:passed", "cargo-app:incomplete"]);
  });

  it("marks a missing id incomplete when nothing explains it", () => {
    const settled = settle({ raw: envelope([ok("cargo-server")]) });
    expect(statuses(settled)).toEqual(["cargo-server:passed", "cargo-app:incomplete"]);
  });

  it("accepts a missing id as skipped only when the parent stopped the worker after a failure", () => {
    const stopped = { raw: envelope([ok("cargo-server")], { done: false }), exit: { code: null, signal: "SIGKILL" }, parentStopped: true };
    const explained = settle({ ...stopped, mainFailed: true });
    expect(statuses(explained)).toEqual(["cargo-server:passed", "cargo-app:skipped"]);
    expect(explained.results[1].reason).toMatch(/stopped/);
    expect(explained.problems).toEqual([]);
    // the same stop with no failure anywhere is not an explanation
    expect(statuses(settle(stopped))).toEqual(["cargo-server:passed", "cargo-app:incomplete"]);
  });

  it("accepts a lane-written skip only after a lane failure without keepGoing", () => {
    const after = envelope([{ id: "cargo-server", status: "failed", ms: 1 }, { id: "cargo-app", status: "skipped", ms: 0 }]);
    expect(settle({ raw: after }).problems).toEqual([]);
    expect(statuses(settle({ raw: after, keepGoing: true }))).toEqual(["cargo-server:failed", "cargo-app:incomplete"]);
    const bare = envelope([ok("cargo-server"), { id: "cargo-app", status: "skipped", ms: 0 }]);
    expect(statuses(settle({ raw: bare }))).toEqual(["cargo-server:passed", "cargo-app:incomplete"]);
  });

  it("accepts a planned `needs` skip under --keep-going (a failed stub-desktop skips cargo-app), and nothing else it skips", () => {
    const needs = envelope([{ id: "cargo-server", status: "failed", ms: 1 }, { id: "cargo-app", status: "skipped", ms: 0, reason: "needs cargo-server" }]);
    const settled = settle({ raw: needs, keepGoing: true });
    expect(statuses(settled)).toEqual(["cargo-server:failed", "cargo-app:skipped"]);
    expect(settled.problems).toEqual([]);
    // the same skip with no failure before it, or with a reason that is not a need, is not accepted
    const noFailure = envelope([ok("cargo-server"), { id: "cargo-app", status: "skipped", ms: 0, reason: "needs cargo-server" }]);
    expect(statuses(settle({ raw: noFailure, keepGoing: true }))).toEqual(["cargo-server:passed", "cargo-app:incomplete"]);
    const notANeed = envelope([{ id: "cargo-server", status: "failed", ms: 1 }, { id: "cargo-app", status: "skipped", ms: 0, reason: "tired" }]);
    expect(statuses(settle({ raw: notANeed, keepGoing: true }))).toEqual(["cargo-server:failed", "cargo-app:incomplete"]);
  });

  it("negative control: the old reading turned the same broken outputs into a passing run", () => {
    for (const raw of ["", null, envelope(expected.map(ok)).slice(0, 40), bareArray([ok("cargo-server")])]) {
      expect(exitCodeFor(legacySettle(raw))).toBe(EXIT.ok);
      expect(legacySettle(raw).every((r) => r.status === "passed" || r.status === "skipped")).toBe(true);
    }
  });
});

describe("the ordered checks of a run", () => {
  const steps = [
    { id: "lint", cmd: "biome" },
    { id: "lab", cmd: null, reason: "no files it covers changed" },
    { id: "cargo-server", cmd: "cargo test" },
  ];
  const byId = (...results) => new Map(results.map((r) => [r.id, r]));

  it("lists a step with no command as a planned skip, and keeps the others as run (control)", () => {
    const { checks, problems } = reconcile(steps, byId(ok("lint"), ok("cargo-server")));
    expect(checks).toEqual([ok("lint"), { id: "lab", status: "skipped", ms: 0, planned: true, reason: "no files it covers changed" }, ok("cargo-server")]);
    expect(problems).toEqual([]);
    expect(exitCodeFor(checks)).toBe(EXIT.ok);
  });

  it("makes a step with a command and no result incomplete instead of skipped", () => {
    const { checks, problems } = reconcile(steps, byId(ok("lint")));
    expect(checks[2]).toMatchObject({ id: "cargo-server", status: "incomplete" });
    expect(problems.join(" ")).toMatch(/cargo-server/);
    expect(exitCodeFor(checks)).toBe(EXIT.failed);
  });
});

describe("exit codes with incomplete", () => {
  it("is a failure that --allow-incomplete cannot clear, and does not hide a real failure or not-run", () => {
    const r = (...statuses) => statuses.map((status) => ({ status }));
    expect(exitCodeFor(r("passed", "incomplete"))).toBe(EXIT.failed);
    expect(exitCodeFor(r("passed", "incomplete"), { allowIncomplete: true })).toBe(EXIT.failed);
    expect(exitCodeFor(r("not-run", "incomplete"), { allowIncomplete: true })).toBe(EXIT.failed);
    expect(exitCodeFor(r("passed", "not-run"), { allowIncomplete: true })).toBe(EXIT.ok);
  });
});

describe("a record of an incomplete run", () => {
  const checks = [ok("lint"), { id: "lab", status: "skipped", ms: 0, planned: true, reason: "none" }, ok("cargo-server")];
  const record = (over = {}) => ({ schema: 2, head: "h2", tree: "t", mode: "default", base: SINCE_LAST_PASS, exit: 0, expected: ["lint", "cargo-server"], problems: [], checks, ...over });
  const now = { head: "h2", tree: "t" };
  const run = (over = {}) => ({ head: "h2", mode: "default", base: SINCE_LAST_PASS, exit: 0, checks, ...over });

  it("is valid when each expected id has one result and skips are planned (control)", () => {
    expect(validateRecord(record())).toEqual({ ok: true });
    expect(checkedFreshness(record(), now)).toBe("fresh-pass");
    expect(okHeadAfter({ schema: 2, okHead: "h1" }, record())).toBe("h2");
  });

  // Fix round 2 (R1): a schema-1 record's okHead must not be carried into the first schema-2 record by a run that proves nothing.
  it("does not carry the okHead of a record from before the result contract forward", () => {
    const legacy = { okHead: "earned-by-the-old-bug" };
    const unproven = [run({ exit: 1, checks: [{ id: "a", status: "failed", ms: 1 }], expected: ["a"], schema: 2, problems: [] }), run({ mode: "fast", expected: ["lint", "cargo-server"], schema: 2, problems: [] }), run({ schema: undefined })];
    for (const ran of unproven) expect(okHeadAfter(legacy, ran)).toBeNull();
    expect(okHeadAfter({ schema: 1, okHead: "x" }, unproven[0])).toBeNull();
    expect(okHeadAfter({ schema: 2, okHead: "kept" }, unproven[0])).toBe("kept");
    expect(okHeadAfter(legacy, record())).toBe("h2");
  });

  it.each([
    ["an incomplete check", { checks: [ok("lint"), { id: "cargo-server", status: "incomplete", ms: 0 }] }],
    ["a duplicate id", { checks: [...checks, ok("lint")] }],
    ["an expected id with no result", { checks: [ok("lint")] }],
    ["an unplanned skip beside exit 0", { checks: [ok("lint"), { id: "cargo-server", status: "skipped", ms: 0 }] }],
    ["a stop-skip beside exit 0", { checks: [ok("lint"), { id: "cargo-server", status: "skipped", ms: 0, reason: "stopped: lint failed" }] }],
    ["an unknown status", { checks: [ok("lint"), { id: "cargo-server", status: "ok", ms: 0 }] }],
    ["an exit that its checks do not give", { checks: [ok("lint"), { id: "cargo-server", status: "failed", ms: 0 }] }],
    ["problems the run recorded", { problems: ["lane worker exited 1"] }],
    ["a record from before the contract (no schema)", { schema: undefined }],
  ])("is not valid with %s, so it is neither fresh nor a base", (_name, over) => {
    const bad = record(over);
    expect(validateRecord(bad).ok).toBe(false);
    expect(checkedFreshness(bad, now)).not.toBe("fresh-pass");
    expect(okHeadAfter({ schema: 2, okHead: "h1" }, run({ ...over, expected: bad.expected, problems: bad.problems, schema: bad.schema }))).toBe("h1");
  });
});
