#!/usr/bin/env node
// Release gate: a tag may only be released from a commit on main that CI vouches for. The commit must be reachable from
// main (never a branch that wasn't merged), and then passes when either
//   1. the pull request merged as this commit (squash-merged PRs run CI on the PR, not on the commit that lands on main)
//      has, as its newest non-cancelled pull-request CI run, one whose `ci-ok` succeeded: selective by design, since
//      `npm run ship`'s local-verify status is the real merge gate, or
//   2. a complete nightly ran exactly this commit (every required job; a run for named specs, a night that skipped and a
//      run that left jobs out never count, and a newer such run does not hide an older complete one).
// A push to main (CI's cache-warming run) and a commit's own `ci-ok` check run are not evidence. Unreadable evidence refuses.
// The decision is tools/ci/evidence.mjs (pure); this file fetches the facts.
//   node tools/ci/release-gate.mjs --sha <commit> [--repo owner/name]
// Reads the GitHub API through `gh` (GH_TOKEN in CI; the workflow needs `checks: read`, `pull-requests: read`, `actions: read`).
// Exit 0 pass, 1 fail. Node built-ins only.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { decideRelease, findNightlyEvidence, readJobs } from "./evidence.mjs";
import { gh, retried } from "./gh.mjs";

export { decideRelease, retried };

/** Whether a compare of `sha...main` says main holds the commit (main is ahead of it, or is it). */
export const reachableFromMain = (compareStatus) => compareStatus === "ahead" || compareStatus === "identical";

const RUNS = 10;

function gather({ repo, sha }) {
  const withJobs = (runs) => runs.slice(0, RUNS).map((run) => ({ run, jobs: run.conclusion === "cancelled" ? [] : readJobs(repo, run) }));
  const pulls = gh(`repos/${repo}/commits/${sha}/pulls`).map((p) => ({
    number: p.number,
    merge_commit_sha: p.merge_commit_sha,
    base_ref: p.base?.ref,
    merged: Boolean(p.merged_at),
    head_sha: p.head.sha,
    head_ref: p.head.ref,
    headRuns: withJobs(gh(`repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${p.head.sha}&event=pull_request&per_page=30`).workflow_runs),
  }));
  // The complete night among every nightly run of this exact commit: idle carry nights pile up on top of it, so page and read jobs
  // newest first until one qualifies (bounded; a refusal says when the bound was hit).
  const found = findNightlyEvidence({
    sha,
    listPage: (page) => gh(`repos/${repo}/actions/workflows/nightly.yml/runs?head_sha=${sha}&per_page=100&page=${page}`).workflow_runs,
    jobsFor: (run) => gh(`repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`).jobs,
  });
  // A tag can point at any commit: only one main holds may be released. The branch is resolved to its commit first, so
  // a tag (or any other ref) named "main" can't stand in for it in the compare.
  const mainSha = gh(`repos/${repo}/git/ref/heads/main`).object.sha;
  const onMain = reachableFromMain(gh(`repos/${repo}/compare/${sha}...${mainSha}`).status);
  return { onMain, pulls, nightlyRuns: found.entry ? [found.entry] : [], nightlyNote: found.note };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
  const sha = arg("--sha");
  const repo = arg("--repo", process.env.GITHUB_REPOSITORY);
  if (!sha || !repo) {
    console.error("usage: release-gate.mjs --sha <commit> --repo <owner/name>");
    process.exit(2);
  }
  let facts;
  try {
    facts = gather({ repo, sha });
  } catch (error) {
    console.error(`release gate: could not read the GitHub API: ${error.stderr || error.message}`);
    process.exit(1);
  }
  const { ok, reason } = decideRelease({ sha, ...facts });
  console.log(`release gate: ${ok ? "pass" : "FAIL"}: ${reason}`);
  process.exit(ok ? 0 : 1);
}
