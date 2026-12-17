#!/usr/bin/env node
// Ships the current branch: `verify --base origin/main` here with the browser checks (the whole branch: its features'
// checks, the smoke e2e specs and the changed ones; every check when the branch touched tooling), then push, open (or
// reuse) the PR, post the `local-verify` commit status that the main ruleset requires, wait for the PR's own CI, and squash
// merge once its `ci-ok` is green. It used to merge at once: 45 of 90 PRs merged before their CI had finished, and five of them
// with a failing one (a time zone only CI has, a check this PC skips), which then failed the nightly for days (#425).
//   npm run ship [-- --title "<subject>"] [--body-file <path>] [--no-merge]
// The status attests HEAD, so the tree must be committed and clean: an uncommitted change would merge unverified.
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gh } from "./ci/gh.mjs";
import { head, treeHash } from "./verify/git.mjs";
import { BRANCH_BASES, freshness, readRecord, validateRecord } from "./verify/record.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CONTEXT = "local-verify";

/**
 * Whether a verify record lets this tree ship: a passing run of exactly this HEAD and tree over the whole branch (its
 * base is main's, or it ran every check), browser checks included, nothing left unrun.
 */
export function gateFor(record, current) {
  const state = freshness(record, current);
  if (state !== "fresh-pass") return { ok: false, reason: `the last verify run is ${state} for this tree` };
  if (record.mode !== "full" && !BRANCH_BASES.includes(record.base)) return { ok: false, reason: `the last verify run checked the changes since ${record.base ?? "an unknown base"}, not the whole branch` };
  if (!record.browser) return { ok: false, reason: "the last verify run skipped the browser checks (VERIFY_BROWSER=1)" };
  const notRun = record.checks.filter((check) => check.status === "not-run").map((check) => check.id);
  if (notRun.length) return { ok: false, reason: `not run here: ${notRun.join(", ")}` };
  // Defence in depth: verify's exit already refuses an incomplete run, but a record is what ships, so it must say the same.
  const valid = validateRecord(record);
  if (!valid.ok) return { ok: false, reason: `the last verify run's record is not complete: ${valid.reason}` };
  return { ok: true };
}

/** The commit status description (GitHub keeps 140 characters). */
export function statusDescription(record) {
  const passed = record.checks.filter((check) => check.status === "passed").length;
  const seconds = Math.round(record.checks.reduce((sum, check) => sum + check.ms, 0) / 1000);
  return `verify passed here on the whole branch: ${passed} checks in ${seconds} s`.slice(0, 140);
}

/** `--title <t>`, `--body-file <p>` and `--no-merge`; anything else is a usage error. */
export function parseArgs(argv) {
  const options = { title: null, bodyFile: null, merge: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--no-merge") options.merge = false;
    else if ((arg === "--title" || arg === "--body-file") && argv[i + 1]) options[arg === "--title" ? "title" : "bodyFile"] = argv[++i];
    else throw new Error(`unknown or incomplete argument: ${arg}`);
  }
  return options;
}

/** What the PR's CI says of a commit: its newest pull-request run. A cancelled one says nothing (a newer run follows it, or someone stopped it), also not that an older run had passed. */
export function ciState(runs) {
  const newest = runs.filter((r) => r.event === "pull_request").sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
  if (!newest || newest.conclusion === "cancelled") return { state: "none" };
  if (newest.status !== "completed") return { state: "running", url: newest.html_url };
  return { state: newest.conclusion === "success" ? "passed" : "failed", url: newest.html_url };
}

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Waits until CI has passed for the commit `list()` reads the runs of; throws when it fails, never starts or takes too long. */
export function waitForCi(list, { sleep = sleepSync, now = Date.now, everyMs = 20_000, startMs = 5 * 60_000, limitMs = 60 * 60_000, log = console.error } = {}) {
  const from = now();
  let told = false;
  for (;;) {
    const ci = ciState(list());
    if (ci.state === "passed") return ci;
    if (ci.state === "failed") throw new Error(`CI failed, so nothing was merged: ${ci.url}`);
    const waited = now() - from;
    if (ci.state === "none" && waited >= startMs) throw new Error("no CI run of this commit was started, or it was cancelled, so nothing was merged");
    if (waited >= limitMs) throw new Error(`CI is still running after ${Math.round(limitMs / 60_000)} minutes, so nothing was merged: ${ci.url}`);
    if (ci.state === "running" && !told) log(`ship: waiting for CI: ${ci.url}`);
    told ||= ci.state === "running";
    sleep(everyMs);
  }
}

/**
 * The commands that merge the PR and remove its branch. `gh`'s own `--delete-branch` also switches this checkout to main,
 * which git refuses in a worktree while another checkout has main: the PR was merged and ship still exited 1 (#510). So a
 * worktree removes only the branch on GitHub.
 */
export function mergeSteps({ pr, sha, repo, branch, worktree }) {
  const merge = ["pr", "merge", pr, "--squash", "--match-head-commit", sha];
  return worktree ? [merge, ["api", "-X", "DELETE", `repos/${repo}/git/refs/heads/${branch}`]] : [[...merge, "--delete-branch"]];
}

const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

function ship(options) {
  const branch = run("git", ["branch", "--show-current"]);
  if (!branch || branch === "main") throw new Error("ship runs on a feature branch, not main");
  if (run("git", ["status", "--porcelain"])) throw new Error("commit or remove your changes first: the status attests HEAD");

  const verify = spawnSync(process.execPath, [path.join(ROOT, "tools", "verify.mjs"), "--base", BRANCH_BASES[0]], { cwd: ROOT, stdio: "inherit", env: { ...process.env, VERIFY_BROWSER: "1" } });
  if (verify.status !== 0) return verify.status ?? 1;
  const record = readRecord(ROOT);
  const gate = gateFor(record, { head: head(ROOT), tree: treeHash(ROOT) });
  if (!gate.ok) throw new Error(`not shipping: ${gate.reason}`);

  run("git", ["push", "-u", "origin", "HEAD"]);
  let pr = spawnSync("gh", ["pr", "view", "--json", "number", "-q", ".number"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  if (!pr) {
    const how = options.title ? ["--title", options.title, ...(options.bodyFile ? ["--body-file", options.bodyFile] : ["--body", ""])] : ["--fill"];
    run("gh", ["pr", "create", "--base", "main", ...how]);
    pr = run("gh", ["pr", "view", "--json", "number", "-q", ".number"]);
  }
  const repo = run("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"]);
  run("gh", ["api", "-X", "POST", `repos/${repo}/statuses/${record.head}`, "-f", "state=success", "-f", `context=${CONTEXT}`, "-f", `description=${statusDescription(record)}`]);
  console.error(`ship: #${pr} has ${CONTEXT} on ${record.head.slice(0, 8)}`);
  if (options.merge) {
    waitForCi(() => gh(`repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${record.head}&event=pull_request&per_page=30`).workflow_runs);
    const worktree = run("git", ["rev-parse", "--absolute-git-dir"]) !== run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    for (const step of mergeSteps({ pr, sha: record.head, repo, branch, worktree })) run("gh", step);
    console.error(`ship: #${pr} merged`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = ship(parseArgs(process.argv.slice(2)));
  } catch (error) {
    console.error(`ship: ${error.message}`);
    process.exitCode = 1;
  }
}
