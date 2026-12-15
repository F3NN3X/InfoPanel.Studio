import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { E2E_JOBS, NIGHTLY_REQUIRED } from "../../tools/ci/evidence.mjs";
import { ghBinary } from "../../tools/ci/gh.mjs";

// The `nightly-covers` command the nightly's `changes` job runs, against a fake `gh` (a node script) so nothing is fetched.
const SHA = "aaaaaaa1111111111111111111111111111111aa";
const evidence = path.resolve("tools/ci/evidence.mjs");
const job = (name, conclusion = "success") => ({ name, conclusion, status: "completed" });
const fullJobs = () => [...NIGHTLY_REQUIRED.single, ...E2E_JOBS].map((name) => job(name));
const skippedJobs = () => [...NIGHTLY_REQUIRED.single, ...E2E_JOBS].map((name) => job(name, name === "changes" || name === "audit" ? "success" : "skipped"));
const nightlyRun = (id, sha = SHA) => ({ id, event: "schedule", status: "completed", conclusion: "success", head_sha: sha, head_branch: "main", created_at: "2026-12-14T00:00:00Z" });

describe("the test-only gh override", () => {
  const fake = { EVIDENCE_GH: "/fake/gh", EVIDENCE_GH_ARGS: '["x.mjs"]' };

  it("replaces gh outside CI, and is ignored in GitHub Actions and CI so the release gate cannot be pointed at a fake", () => {
    expect(ghBinary(fake)).toEqual({ bin: "/fake/gh", lead: ["x.mjs"] });
    expect(ghBinary({})).toEqual({ bin: "gh", lead: [] });
    expect(ghBinary({ ...fake, GITHUB_ACTIONS: "true" })).toEqual({ bin: "gh", lead: [] });
    expect(ghBinary({ ...fake, CI: "true" })).toEqual({ bin: "gh", lead: [] });
    expect(ghBinary({ ...fake, GITHUB_ACTIONS: "", CI: "" })).toEqual({ bin: "/fake/gh", lead: ["x.mjs"] });
  });
});

describe("evidence.mjs nightly-covers", () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "evidence-cli-"));
    fs.writeFileSync(
      path.join(dir, "fake-gh.mjs"),
      `import fs from "node:fs";
const scenario = JSON.parse(fs.readFileSync(process.env.FAKE_GH_SCENARIO, "utf8"));
const target = process.argv[3] ?? "";
fs.appendFileSync(process.env.FAKE_GH_CALLS, target + "\\n");
if (scenario.fail) { console.error("HTTP 502"); process.exit(1); }
const jobs = target.match(/runs\\/(\\d+)\\/jobs/);
console.log(JSON.stringify(jobs ? { jobs: scenario.jobs[jobs[1]] } : { workflow_runs: scenario.runs }));
`,
    );
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (scenario, args = ["nightly-covers", "--sha", SHA, "--repo", "o/r"], env = {}) => {
    fs.writeFileSync(path.join(dir, "scenario.json"), JSON.stringify(scenario));
    const calls = path.join(dir, "calls.txt");
    fs.rmSync(calls, { force: true });
    const result = spawnSync(process.execPath, [evidence, ...args], {
      encoding: "utf8",
      env: { ...process.env, GITHUB_ACTIONS: "", CI: "", EVIDENCE_GH: process.execPath, EVIDENCE_GH_ARGS: JSON.stringify([path.join(dir, "fake-gh.mjs")]), FAKE_GH_SCENARIO: path.join(dir, "scenario.json"), FAKE_GH_CALLS: calls, ...env },
    });
    return { code: result.status, out: result.stdout + result.stderr, calls: fs.existsSync(calls) ? fs.readFileSync(calls, "utf8").trim().split("\n") : [] };
  };

  it("exits 0 when the newest complete night ran this commit (control)", () => {
    const result = run({ runs: [nightlyRun(2)], jobs: { 2: fullJobs() } });
    expect(result.code).toBe(0);
    expect(result.calls.some((c) => c.includes("workflows/nightly.yml/runs"))).toBe(true);
    expect(result.calls.some((c) => c.includes("runs/2/jobs"))).toBe(true);
  });

  it("exits 1 when the only night was for named specs or skipped, or for another commit", () => {
    expect(run({ runs: [nightlyRun(2)], jobs: { 2: skippedJobs() } }).code).toBe(1);
    expect(run({ runs: [nightlyRun(2, "bbbbbbb")], jobs: { 2: fullJobs() } }).code).toBe(1);
  });

  it("exits 1 (the night runs) when the API fails, quickly, with the reason on stderr", () => {
    const started = Date.now();
    const result = run({ fail: true });
    expect(result.code).toBe(1);
    expect(result.out).toContain("the night runs");
    expect(Date.now() - started).toBeLessThan(15000);
  });

  it("exits 1 when the deadline passes before the evidence is read, even if a complete night exists", () => {
    const result = run({ runs: [nightlyRun(2)], jobs: { 2: fullJobs() } }, undefined, { EVIDENCE_DEADLINE_MS: "0" });
    expect(result.code).toBe(1);
    expect(result.calls.some((c) => c.includes("/jobs"))).toBe(false);
  });

  it("exits 2 on a missing commit or an unknown command", () => {
    expect(run({}, ["nightly-covers", "--repo", "o/r"]).code).toBe(2);
    expect(run({}, ["whatever", "--sha", SHA, "--repo", "o/r"]).code).toBe(2);
  });
});
