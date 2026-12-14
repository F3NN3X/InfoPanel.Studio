import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyCiRun, classifyNightlyRun, decideRelease, E2E_JOBS, nightlyCovers, NIGHTLY_REQUIRED } from "../../tools/ci/evidence.mjs";

// F-009: what a CI or nightly run was decides whether it is evidence. A named-spec dispatch, a cache-warming push and a
// skip-only night never qualify, a newer non-qualifying run never hides an older qualifying one, and anything unreadable
// means "run again". Every fixture here is saved-metadata shaped (the GitHub fields the gate reads); nothing is fetched.

const S = "aaaaaaa1111111111111111111111111111111aa";
const S0 = "bbbbbbb0000000000000000000000000000000bb";
const job = (name, conclusion = "success") => ({ name, conclusion, status: "completed" });
const run = (over = {}) => ({ id: 1, event: "schedule", status: "completed", conclusion: "success", head_sha: S, head_branch: "main", pull_requests: [], created_at: "2026-12-14T00:00:00Z", ...over });

const e2eNames = E2E_JOBS.map((n) => n);
const fullNight = (over = {}) => [...NIGHTLY_REQUIRED.single, ...e2eNames, "perf", "report"].map((name) => job(name)).map((j) => ({ ...j, ...(over[j.name] ? { conclusion: over[j.name] } : {}) }));
const without = (jobs, ...names) => jobs.filter((j) => !names.includes(j.name));
const skippedExcept = (...keep) => fullNight().map((j) => (keep.includes(j.name) ? j : { ...j, conclusion: "skipped" }));
const specsDispatch = () => [...skippedExcept("changes", "audit"), job("specs")];

const night = (r, jobs) => ({ run: r, jobs });

/** What the nightly's `changes` job and release-gate.mjs did before: any successful run's SHA, the newest only. */
const legacyCovers = (newestSuccess, sha) => newestSuccess?.head_sha === sha;

describe("a nightly run as evidence", () => {
  it("qualifies a complete scheduled night and a complete manual one on main (control)", () => {
    expect(classifyNightlyRun(run(), fullNight())).toMatchObject({ kind: "full", qualifies: true });
    expect(classifyNightlyRun(run({ event: "workflow_dispatch" }), fullNight())).toMatchObject({ kind: "full", qualifies: true });
  });

  it("does not qualify a dispatch for named specs, which the old reading took for a whole night", () => {
    const r = run({ event: "workflow_dispatch" });
    expect(classifyNightlyRun(r, specsDispatch())).toMatchObject({ kind: "diagnostic", qualifies: false });
    expect(legacyCovers(r, S)).toBe(true);
  });

  it.each([
    ["a skip-only night (every job skipped but the change check)", skippedExcept("changes", "audit")],
    ["a night with windows skipped", fullNight({ windows: "skipped" })],
    ["a night with a failed job inside a green run", fullNight({ linux: "failure" })],
    ["a night with a cancelled job", fullNight({ audit: "cancelled" })],
    ["a night with an e2e shard missing", without(fullNight(), E2E_JOBS[5])],
    ["a night with an e2e shard skipped", fullNight({ [E2E_JOBS[2]]: "skipped" })],
    ["a night with no change check", without(fullNight(), "changes")],
  ])("does not qualify %s", (_name, jobs) => {
    const verdict = classifyNightlyRun(run(), jobs);
    expect(verdict.qualifies).toBe(false);
    expect(verdict.kind).not.toBe("full");
  });

  it("does not qualify another branch, another event, a failed or cancelled run, or unreadable jobs", () => {
    expect(classifyNightlyRun(run({ head_branch: "ci/x" }), fullNight()).qualifies).toBe(false);
    expect(classifyNightlyRun(run({ event: "push" }), fullNight()).qualifies).toBe(false);
    expect(classifyNightlyRun(run({ conclusion: "failure" }), fullNight()).qualifies).toBe(false);
    expect(classifyNightlyRun(run({ conclusion: "cancelled" }), fullNight()).qualifies).toBe(false);
    expect(classifyNightlyRun(run(), null)).toMatchObject({ kind: "unknown", qualifies: false });
    expect(classifyNightlyRun(run(), "oops").qualifies).toBe(false);
  });

  it("keeps its required jobs in step with nightly.yml (a renamed job or a new shard cannot be missed silently)", () => {
    const yml = fs.readFileSync(new URL("../../.github/workflows/nightly.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const jobIds = [...yml.slice(yml.indexOf("\njobs:")).matchAll(/^ {2}([a-z0-9_-]+):\s*$/gm)].map((m) => m[1]);
    for (const id of [...NIGHTLY_REQUIRED.single, "e2e", "specs"]) expect(jobIds).toContain(id);
    const os = yml.match(/os: \[([^\]]+)\]/)[1].split(",").map((s) => s.trim());
    const shard = yml.match(/shard: \[([^\]]+)\]/)[1].split(",").map((s) => s.trim());
    expect([...E2E_JOBS].sort()).toEqual(os.flatMap((o) => shard.map((s) => `e2e (${o}, ${s})`)).sort());
  });
});

describe("whether the nightly may skip", () => {
  const entry = (r, jobs) => ({ run: r, jobs });
  const covers = (entries, sha = S) => nightlyCovers({ runs: entries, sha, jobsFor: (e) => e.jobs });

  it("skips a main that the last complete night already ran, and runs for any other (controls)", () => {
    expect(covers([entry(run(), fullNight())])).toBe(true);
    expect(covers([entry(run({ head_sha: S0 }), fullNight())])).toBe(false);
  });

  it("runs after a dispatch for named specs on the same commit, whose old reading said nothing to do", () => {
    const diag = run({ event: "workflow_dispatch", id: 2 });
    expect(covers([entry(diag, specsDispatch())])).toBe(false);
    expect(legacyCovers(diag, S)).toBe(true);
  });

  it("does not let a skip-only night inherit the evidence of the diagnostic before it", () => {
    const carry = run({ id: 3 });
    expect(covers([entry(carry, skippedExcept("changes", "audit")), entry(run({ event: "workflow_dispatch", id: 2 }), specsDispatch())])).toBe(false);
    expect(legacyCovers(carry, S)).toBe(true);
  });

  it("looks past a newer diagnostic and a newer skip-only night to the last complete one", () => {
    const entries = [entry(run({ id: 5, event: "workflow_dispatch" }), specsDispatch()), entry(run({ id: 4 }), skippedExcept("changes", "audit")), entry(run({ id: 3 }), fullNight())];
    expect(covers(entries)).toBe(true);
    expect(covers(entries, S0)).toBe(false);
  });

  it("stops at the newest complete night: an older complete one on this commit does not cover a main that moved on", () => {
    expect(covers([entry(run({ id: 9, head_sha: S0 }), fullNight()), entry(run({ id: 3 }), fullNight())])).toBe(false);
  });

  it("runs when the evidence is unreadable, and carries on to an older readable night", () => {
    expect(covers([])).toBe(false);
    expect(covers([entry(run(), null)])).toBe(false);
    expect(nightlyCovers({ runs: [{ run: run({ id: 2 }) }, { run: run({ id: 1 }) }], sha: S, jobsFor: (e) => { if (e.run.id === 2) throw new Error("API 502"); return fullNight(); } })).toBe(true);
  });
});

describe("a CI run as evidence", () => {
  const ciJobs = (over = {}) => ["plan", "lint", "typecheck-build", "unit", "flake-unit", "lab", "server", "rust", "audit", "ci-ok"].map((name) => job(name, over[name] ?? "success"));
  const selective = () => ciJobs({ "flake-unit": "skipped", lab: "skipped", server: "skipped", rust: "skipped" });
  const skipOnly = () => ciJobs({ lint: "skipped", "typecheck-build": "skipped", unit: "skipped", "flake-unit": "skipped", lab: "skipped", server: "skipped", rust: "skipped", audit: "skipped" });
  const pr = (over = {}) => run({ event: "pull_request", pull_requests: [{ number: 7 }], ...over });

  it("qualifies a selective pull-request run and a skip-only one (ship's local-verify status is the merge gate)", () => {
    expect(classifyCiRun(pr(), selective())).toMatchObject({ kind: "pr", qualifies: true });
    expect(classifyCiRun(pr(), skipOnly())).toMatchObject({ kind: "pr", qualifies: true });
  });

  it("never qualifies a push to main: that run only warms the caches and its ci-ok leaves the checks out", () => {
    const warm = run({ event: "push" });
    const jobs = ciJobs({ lint: "skipped", "typecheck-build": "skipped", unit: "skipped", lab: "skipped", audit: "skipped" });
    expect(classifyCiRun(warm, jobs)).toMatchObject({ kind: "warm", qualifies: false });
    expect(classifyCiRun(pr(), jobs).qualifies).toBe(true); // the same jobs on a pull request are selective evidence: the event is what differs
  });

  it.each([
    ["ci-ok failed", ciJobs({ "ci-ok": "failure" })],
    ["ci-ok cancelled", ciJobs({ "ci-ok": "cancelled" })],
    ["ci-ok skipped", ciJobs({ "ci-ok": "skipped" })],
    ["no ci-ok", ciJobs().filter((j) => j.name !== "ci-ok")],
    ["a failed job under a green ci-ok", ciJobs({ unit: "failure" })],
    ["unreadable jobs", null],
  ])("does not qualify a pull-request run with %s", (_name, jobs) => {
    expect(classifyCiRun(pr(), jobs).qualifies).toBe(false);
  });

  it("does not qualify a cancelled or failed run, or a manual or scheduled event", () => {
    expect(classifyCiRun(pr({ conclusion: "cancelled" }), selective()).qualifies).toBe(false);
    expect(classifyCiRun(pr({ conclusion: "failure" }), selective()).qualifies).toBe(false);
    expect(classifyCiRun(pr({ event: "workflow_dispatch" }), selective()).qualifies).toBe(false);
  });
});

describe("the release decision", () => {
  const ciJobs = (over = {}) => ["plan", "lint", "typecheck-build", "unit", "audit", "ci-ok"].map((name) => job(name, over[name] ?? "success"));
  const prRun = (over = {}) => run({ id: 20, event: "pull_request", head_sha: "feed", head_branch: "feature", pull_requests: [{ number: 7 }], created_at: "2026-12-14T10:00:00Z", ...over });
  const pull = (over = {}) => ({ number: 7, merge_commit_sha: S, base_ref: "main", merged: true, head_sha: "feed", head_ref: "feature", headRuns: [{ run: prRun(), jobs: ciJobs() }], ...over });
  const base = { sha: S, onMain: true, pulls: [], nightlyRuns: [] };
  const ok = (over) => decideRelease({ ...base, ...over });

  it("passes the merge commit of a pull request whose newest pull-request run on its head was green (selective evidence kept)", () => {
    const verdict = ok({ pulls: [pull()] });
    expect(verdict).toMatchObject({ ok: true, evidence: "pr" });
    expect(verdict.reason).toContain("#7");
  });

  it("passes a commit with a complete night on exactly it, whichever other runs came after", () => {
    const entries = [night(run({ id: 9, event: "workflow_dispatch" }), specsDispatch()), night(run({ id: 3 }), fullNight())];
    expect(ok({ nightlyRuns: entries })).toMatchObject({ ok: true, evidence: "nightly" });
  });

  it.each([
    ["a night for another commit", { nightlyRuns: [night(run({ head_sha: S0 }), fullNight())] }],
    ["a dispatch for named specs", { nightlyRuns: [night(run({ event: "workflow_dispatch" }), specsDispatch())] }],
    ["a skip-only night", { nightlyRuns: [night(run(), skippedExcept("changes", "audit"))] }],
    ["an incomplete night", { nightlyRuns: [night(run(), without(fullNight(), "windows"))] }],
    ["a night whose jobs could not be read", { nightlyRuns: [night(run(), null)] }],
    ["a pull request merged as another commit", { pulls: [pull({ merge_commit_sha: S0 })] }],
    ["a pull request into another branch", { pulls: [pull({ base_ref: "dev" })] }],
    ["a pull request that was not merged", { pulls: [pull({ merged: false })] }],
    ["a run belonging to another pull request", { pulls: [pull({ headRuns: [{ run: prRun({ pull_requests: [{ number: 99 }] }), jobs: ciJobs() }] })] }],
    ["a run of another branch with no pull request attached", { pulls: [pull({ headRuns: [{ run: prRun({ pull_requests: [], head_branch: "other" }), jobs: ciJobs() }] })] }],
    ["a run of another head commit", { pulls: [pull({ headRuns: [{ run: prRun({ head_sha: "dead" }), jobs: ciJobs() }] })] }],
    ["a red ci-ok", { pulls: [pull({ headRuns: [{ run: prRun(), jobs: ciJobs({ "ci-ok": "failure" }) }] })] }],
    ["a warm push run standing in for the pull request", { pulls: [pull({ headRuns: [{ run: prRun({ event: "push", pull_requests: [] }), jobs: ciJobs() }] })] }],
    ["unreadable pull-request jobs", { pulls: [pull({ headRuns: [{ run: prRun(), jobs: null }] })] }],
    ["no runs for the pull request", { pulls: [pull({ headRuns: [] })] }],
    ["runs that could not be listed", { pulls: [pull({ headRuns: null })] }],
  ])("refuses %s", (_name, over) => {
    expect(ok(over).ok).toBe(false);
  });

  it("ties a run to its pull request by branch once GitHub has emptied pull_requests (the branch is deleted on merge)", () => {
    expect(ok({ pulls: [pull({ headRuns: [{ run: prRun({ pull_requests: [] }), jobs: ciJobs() }] })] }).ok).toBe(true);
  });

  it("lets the newest pull-request run decide: a later red run blocks an older green one, a later cancelled run does not", () => {
    const older = { run: prRun({ id: 20, created_at: "2026-12-14T10:00:00Z" }), jobs: ciJobs() };
    const redLater = { run: prRun({ id: 21, created_at: "2026-12-14T11:00:00Z", conclusion: "failure" }), jobs: ciJobs({ "ci-ok": "failure" }) };
    const cancelledLater = { run: prRun({ id: 22, created_at: "2026-12-14T11:00:00Z", conclusion: "cancelled" }), jobs: ciJobs({ "ci-ok": "cancelled" }) };
    expect(ok({ pulls: [pull({ headRuns: [older, redLater] })] }).ok).toBe(false);
    expect(ok({ pulls: [pull({ headRuns: [older, cancelledLater] })] }).ok).toBe(true);
  });

  it("refuses a commit main does not hold, however much evidence it has", () => {
    for (const onMain of [false, undefined]) {
      const verdict = ok({ onMain, pulls: [pull()], nightlyRuns: [night(run(), fullNight())] });
      expect(verdict.ok).toBe(false);
      expect(verdict.reason).toContain("not on main");
    }
  });

  it("negative control: the old gate accepted a warm push's ci-ok and a diagnostic night for the same commits", () => {
    const oldGate = ({ commitChecks, nightlyShas }) => commitChecks.some((c) => c.name === "ci-ok" && c.conclusion === "success") || nightlyShas.includes(S);
    expect(oldGate({ commitChecks: [{ name: "ci-ok", conclusion: "success" }], nightlyShas: [] })).toBe(true);
    expect(oldGate({ commitChecks: [], nightlyShas: [S] })).toBe(true);
    const warmJobs = [job("plan"), job("server"), job("rust"), job("ci-ok"), ...["lint", "typecheck-build", "unit", "audit"].map((n) => job(n, "skipped"))];
    expect(ok({ pulls: [pull({ merge_commit_sha: S, headRuns: [{ run: run({ event: "push" }), jobs: warmJobs }] })] }).ok).toBe(false);
  });
});
