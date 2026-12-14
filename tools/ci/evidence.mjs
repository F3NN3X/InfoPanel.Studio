#!/usr/bin/env node
// What a CI or nightly run is evidence of (F-009). Pure decisions over GitHub's run and job metadata, plus the `gh` calls
// that fetch it for the two callers: the nightly's `changes` job (may this night skip?) and release-gate.mjs (may this
// commit be released?). A run is evidence only for what it actually did:
//   full        a complete nightly on exactly its commit: scheduled or manual on main, every required job succeeded
//   diagnostic  a nightly dispatched for named specs (the `specs` job ran): never evidence
//   carry       a night that skipped because main had not moved: never evidence of its own
//   warm        CI's push to main, which only saves caches and whose ci-ok leaves the checks out: never evidence
//   pr          a pull-request CI run whose ci-ok succeeded: selective by design, since `npm run ship`'s local-verify status is the merge gate
// Anything unreadable (jobs that could not be fetched, a missing field) is `unknown` and never qualifies: a fresh run is needed.
//   node tools/ci/evidence.mjs nightly-covers --sha <commit> [--repo owner/name]   exit 0: a complete night already ran this commit; 1: run
// Node built-ins only.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { gh, makeGh } from "./gh.mjs";

/** The jobs a complete night has (kept in step with .github/workflows/nightly.yml by tests/tools/ci-evidence.test.mjs). */
export const NIGHTLY_REQUIRED = { single: ["changes", "linux", "windows", "audit"], e2e: { os: ["ubuntu-26.04", "windows-latest"], shard: ["1", "2", "3"] } };
export const E2E_JOBS = NIGHTLY_REQUIRED.e2e.os.flatMap((os) => NIGHTLY_REQUIRED.e2e.shard.map((shard) => `e2e (${os}, ${shard})`));
const NIGHT_EVENTS = new Set(["schedule", "workflow_dispatch"]);

const verdict = (kind, qualifies, reason) => ({ kind, qualifies, reason });
const named = (jobs, name) => jobs.filter((job) => job.name === name);
const succeeded = (jobs, name) => {
  const found = named(jobs, name);
  return found.length > 0 && found.every((job) => job.conclusion === "success");
};

/** What a nightly workflow run was. `jobs` is the run's (latest attempt) job list, or null when it could not be read. */
export function classifyNightlyRun(run, jobs) {
  if (!Array.isArray(jobs)) return verdict("unknown", false, "the run's jobs could not be read");
  if (run?.conclusion !== "success") return verdict("failed", false, `the run ${run?.conclusion ?? "has no conclusion"}`);
  if (run.head_branch !== "main") return verdict("other", false, `it ran on ${run.head_branch}, not main`);
  if (!NIGHT_EVENTS.has(run.event)) return verdict("other", false, `a ${run.event} run is not a night`);
  if (named(jobs, "specs").some((job) => job.conclusion !== "skipped")) return verdict("diagnostic", false, "it ran named specs only (the `specs` job), not the night");
  const required = [...NIGHTLY_REQUIRED.single, ...E2E_JOBS];
  if (required.every((name) => succeeded(jobs, name))) return verdict("full", true, "every required job succeeded");
  const heavy = required.filter((name) => name !== "changes" && name !== "audit");
  if (succeeded(jobs, "changes") && heavy.every((name) => named(jobs, name).every((job) => job.conclusion === "skipped"))) return verdict("carry", false, "it skipped: main had not moved");
  return verdict("incomplete", false, `missing or not green: ${required.filter((name) => !succeeded(jobs, name)).join(", ")}`);
}

/** What a CI workflow run was. */
export function classifyCiRun(run, jobs) {
  if (run?.event === "push") return verdict("warm", false, "a push to main only warms the caches; its ci-ok leaves the checks out");
  if (run?.event !== "pull_request") return verdict("other", false, `a ${run?.event} run is not pull-request evidence`);
  if (!Array.isArray(jobs)) return verdict("unknown", false, "the run's jobs could not be read");
  if (run.conclusion !== "success") return verdict("failed", false, `the run ${run.conclusion ?? "has no conclusion"}`);
  if (!succeeded(jobs, "ci-ok")) return verdict("incomplete", false, "ci-ok did not succeed");
  const bad = jobs.filter((job) => job.conclusion === "failure" || job.conclusion === "cancelled" || job.conclusion === "timed_out");
  if (bad.length) return verdict("incomplete", false, `a job did not pass: ${bad.map((job) => job.name).join(", ")}`);
  return verdict("pr", true, "ci-ok succeeded on a pull-request run");
}

const newestFirst = (a, b) => (a.run.created_at === b.run.created_at ? b.run.id - a.run.id : a.run.created_at < b.run.created_at ? 1 : -1);

/**
 * Whether the nightly may skip: the newest complete night (looking past diagnostic, skip-only, failed and unreadable runs, newest
 * first) ran this commit. `runs`: [{ run }], newest first; `jobsFor(entry)` returns its jobs (a throw counts as unreadable).
 */
export function nightlyCovers({ runs, sha, jobsFor, now = Date.now, deadline = Number.POSITIVE_INFINITY }) {
  for (const entry of runs) {
    if (now() > deadline) return false; // too slow to know: the night runs
    let jobs;
    try {
      jobs = jobsFor(entry);
    } catch {
      jobs = null;
    }
    if (classifyNightlyRun(entry.run, jobs).qualifies) return entry.run.head_sha === sha;
  }
  return false;
}

/**
 * Whether a run belongs to this pull request: it ran on the PR's head commit, and GitHub lists the PR on it. GitHub empties a run's
 * `pull_requests` once the PR's branch is deleted (ship deletes it on merge), so an empty list is tied by the head branch instead.
 */
const belongsTo = (run, pull) => run.head_sha === pull.head_sha && ((run.pull_requests ?? []).length ? run.pull_requests.some((p) => p.number === pull.number) : Boolean(pull.head_ref) && run.head_branch === pull.head_ref);

/**
 * A commit's complete night among its nightly runs, which `listPage(page)` returns newest first (carry nights pile up on an
 * unchanged main, so the complete one can be far down). Reads jobs only for this commit's successful runs, stops at the first
 * complete night, and gives up with a note after `maxPages` pages or `maxJobFetches` job reads, so a refusal says that it
 * stopped looking. A listing that simply ends returns no note. A failing `listPage` throws (the gate then fails closed).
 */
export function findNightlyEvidence({ sha, listPage, jobsFor, perPage = 100, maxPages = 5, maxJobFetches = 120 }) {
  const short = sha.slice(0, 7);
  let fetched = 0;
  for (let page = 1; page <= maxPages; page++) {
    const runs = listPage(page);
    for (const run of runs) {
      if (run.head_sha !== sha || run.conclusion !== "success") continue;
      if (fetched >= maxJobFetches) return { entry: null, note: `search limit reached: the jobs of ${fetched} runs of ${short} were read without finding a complete night` };
      fetched++;
      let jobs;
      try {
        jobs = jobsFor(run);
      } catch {
        jobs = null;
      }
      if (classifyNightlyRun(run, jobs).qualifies) return { entry: { run, jobs }, note: null };
    }
    if (runs.length < perPage) return { entry: null, note: null };
  }
  return { entry: null, note: `search limit reached: ${maxPages} pages of ${perPage} runs for ${short} were read without finding a complete night` };
}

/** The verdict on one pull request's CI evidence: the newest non-cancelled pull-request run of this pull request decides. */
function pullEvidence(pull) {
  if (!Array.isArray(pull.headRuns)) return { ok: false, reason: `#${pull.number}: its CI runs could not be read` };
  const tied = pull.headRuns
    .filter((entry) => entry.run.event === "pull_request" && entry.run.conclusion !== "cancelled" && belongsTo(entry.run, pull))
    .sort(newestFirst);
  if (!tied.length) return { ok: false, reason: `#${pull.number}: no pull-request CI run of it` };
  const result = classifyCiRun(tied[0].run, tied[0].jobs);
  return { ok: result.qualifies, reason: `#${pull.number}: ${result.reason}` };
}

/**
 * The release decision, pure. `onMain`: the commit is reachable from main. `pulls`: the PRs of the commit, each
 * { number, merge_commit_sha, base_ref, merged, head_sha, head_ref, headRuns: [{ run, jobs }] | null }. `nightlyRuns`: [{ run, jobs }] of the nightly
 * on this commit. Passes on the merge commit of a PR whose newest pull-request ci-ok succeeded, or on a complete night on exactly
 * this commit. Returns { ok, reason, evidence }.
 */
export function decideRelease({ sha, onMain, pulls = [], nightlyRuns = [], nightlyNote = null }) {
  const short = sha.slice(0, 7);
  if (onMain !== true) return { ok: false, reason: `${short} is not on main: only a merged commit is released`, evidence: null };
  const why = [];
  for (const pull of pulls) {
    if (!pull.merged || pull.merge_commit_sha !== sha || pull.base_ref !== "main") {
      why.push(`#${pull.number} is not the merged pull request into main of ${short}`);
      continue;
    }
    const result = pullEvidence(pull);
    if (result.ok) return { ok: true, reason: `${result.reason}; merged as ${short}`, evidence: "pr" };
    why.push(result.reason);
  }
  for (const entry of nightlyRuns) {
    const result = entry.run.head_sha === sha ? classifyNightlyRun(entry.run, entry.jobs) : verdict("other", false, "another commit");
    if (result.qualifies) return { ok: true, reason: `a complete nightly (run ${entry.run.id}) ran ${short}`, evidence: "nightly" };
    why.push(`nightly run ${entry.run.id}: ${result.kind}, ${result.reason}`);
  }
  if (nightlyNote) why.push(nightlyNote);
  return { ok: false, reason: `${short} has no qualifying evidence: no merged pull request with a green pull-request ci-ok, and no complete nightly on this commit (${why.join("; ") || "nothing found"})`, evidence: null };
}

const jobsOf = (repo, run) => gh(`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`).jobs;
/** Jobs of a run, or null when they cannot be read (never a guess). */
export function readJobs(repo, run) {
  try {
    return jobsOf(repo, run);
  } catch {
    return null;
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
  const [command] = process.argv.slice(2);
  const sha = arg("--sha");
  const repo = arg("--repo", process.env.GITHUB_REPOSITORY ?? process.env.GH_REPO);
  if (command !== "nightly-covers" || !sha || !repo) {
    console.error("usage: evidence.mjs nightly-covers --sha <commit> [--repo owner/name]");
    process.exit(2);
  }
  // A lookup that errors or runs out of time answers "not covered": the night runs. Its retries stay well inside the job's timeout.
  const quick = makeGh({ delays: [500, 1500], timeoutMs: 20000 });
  const deadline = Date.now() + Number(process.env.EVIDENCE_DEADLINE_MS ?? 100000);
  let covered = false;
  try {
    const runs = quick(`repos/${repo}/actions/workflows/nightly.yml/runs?branch=main&status=success&per_page=30`).workflow_runs.map((run) => ({ run }));
    covered = nightlyCovers({ runs, sha, deadline, jobsFor: (entry) => quick(`repos/${repo}/actions/runs/${entry.run.id}/jobs?filter=latest&per_page=100`).jobs });
  } catch (error) {
    console.error(`evidence: could not read the nightly's runs, so the night runs: ${error.stderr || error.message}`);
  }
  console.log(covered ? `a complete night already ran ${sha.slice(0, 7)}` : `no complete night on ${sha.slice(0, 7)}`);
  process.exit(covered ? 0 : 1);
}
