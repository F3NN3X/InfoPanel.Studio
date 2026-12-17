#!/usr/bin/env node
// Ships the current branch: push, open (or reuse) the PR so that its CI starts, and beside that CI run `verify --base origin/main`
// here with the browser checks (the whole branch: its features' checks, the smoke e2e specs and the changed ones; every check
// when the branch touched tooling). Then post the `local-verify` commit status that the main ruleset requires, wait for the
// PR's own CI, and squash merge once its `ci-ok` is green. It used to merge at once: 45 of 90 PRs merged before their CI had finished, and five of them
// with a failing one (a time zone only CI has, a check this PC skips), which then failed the nightly for days (#425).
//   npm run ship [-- --title "<subject>"] [--body-file <path>] [--no-merge] [--local-ci]
// `--local-ci` (GitHub slow or down) runs CI's Linux jobs here in Docker beside the verify (tools/ci/local-ci.mjs) and merges on them
// instead of waiting. They get a status of their own, `local-linux`, so it stays visible which machine ran them; a CI run that has
// failed by then still stops the merge.
// The status attests HEAD, so the tree must be committed and clean: an uncommitted change would merge unverified.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gh } from "./ci/gh.mjs";
import { head, treeHash } from "./verify/git.mjs";
import { BRANCH_BASES, freshness, readRecord, validateRecord } from "./verify/record.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CONTEXT = "local-verify";
export const LINUX_CONTEXT = "local-linux";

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

/** `--title <t>`, `--body-file <p>`, `--no-merge` and `--local-ci`; anything else is a usage error. */
export function parseArgs(argv) {
  const options = { title: null, bodyFile: null, merge: true, localCi: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--no-merge") options.merge = false;
    else if (arg === "--local-ci") options.localCi = true;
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

/** `tools/ci/local-ci.mjs`, started now with its lines in `log`; `done` resolves with its exit code, `stop` ends it and its containers. */
function startLocalCi(log) {
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const script = path.join(ROOT, "tools", "ci", "local-ci.mjs");
  const out = fs.openSync(log, "w");
  const child = spawn(process.execPath, [script], { cwd: ROOT, stdio: ["ignore", out, out] });
  const done = new Promise((resolve) => {
    child.on("error", () => resolve(1));
    child.on("close", (code) => resolve(code ?? 1));
  });
  const stop = () => {
    child.kill();
    spawnSync(process.execPath, [script, "--stop"], { cwd: ROOT, stdio: "ignore" });
  };
  return { done, stop };
}

/** The PR of the pushed branch, opened when there is none. */
function pullRequest(options) {
  const number = () => spawnSync("gh", ["pr", "view", "--json", "number", "-q", ".number"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  const open = number();
  if (open) return open;
  const how = options.title ? ["--title", options.title, ...(options.bodyFile ? ["--body-file", options.bodyFile] : ["--body", ""])] : ["--fill"];
  run("gh", ["pr", "create", "--base", "main", ...how]);
  return run("gh", ["pr", "view", "--json", "number", "-q", ".number"]);
}

async function ship(options) {
  const branch = run("git", ["branch", "--show-current"]);
  if (!branch || branch === "main") throw new Error("ship runs on a feature branch, not main");
  if (run("git", ["status", "--porcelain"])) throw new Error("commit or remove your changes first: the status attests HEAD");

  // First the PR: its CI takes as long as the verify, so the two run side by side. The pre-push hook (.githooks) would verify before the
  // push what is verified below; nothing is merged before that.
  run("git", ["push", "--no-verify", "-u", "origin", "HEAD"]);
  const pr = pullRequest(options);
  const repo = run("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"]);
  const sha = head(ROOT);
  const ciRuns = () => gh(`repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=pull_request&per_page=30`).workflow_runs;
  const refuseFailed = () => {
    const ci = ciState(ciRuns());
    if (ci.state === "failed") throw new Error(`CI failed, so nothing was merged: ${ci.url}`);
  };
  refuseFailed();
  console.error(`ship: #${pr} is open; its CI and the verify here run side by side`);

  const log = path.join(ROOT, ".cache", "local-ci.log");
  const linux = options.localCi ? startLocalCi(log) : null;
  const verify = spawnSync(process.execPath, [path.join(ROOT, "tools", "verify.mjs"), "--base", BRANCH_BASES[0]], { cwd: ROOT, stdio: "inherit", env: { ...process.env, VERIFY_BROWSER: "1" } });
  const record = readRecord(ROOT);
  const gate = verify.status === 0 ? gateFor(record, { head: head(ROOT), tree: treeHash(ROOT) }) : { ok: false, reason: "verify did not pass" };
  // the status and the merge below are for the commit that was pushed
  if (gate.ok && record.head !== sha) Object.assign(gate, { ok: false, reason: "HEAD moved while verify ran" });
  if (!gate.ok) {
    linux?.stop();
    console.error(`ship: not shipping: ${gate.reason}. #${pr} stays open.`);
    return verify.status || 1;
  }

  const post = (context, description) => run("gh", ["api", "-X", "POST", `repos/${repo}/statuses/${sha}`, "-f", "state=success", "-f", `context=${context}`, "-f", `description=${description}`]);
  if (linux) {
    console.error(`ship: waiting for the Linux jobs here: ${log}`);
    if ((await linux.done) !== 0) throw new Error(`the Linux jobs here failed, so nothing was merged: ${log}`);
    post(LINUX_CONTEXT, "CI's Linux jobs passed here in Docker (tools/ci/local-ci.mjs)");
  }
  post(CONTEXT, statusDescription(record));
  console.error(`ship: #${pr} has ${CONTEXT} on ${sha.slice(0, 8)}`);
  if (options.merge) {
    if (linux) refuseFailed();
    else waitForCi(ciRuns);
    const worktree = run("git", ["rev-parse", "--absolute-git-dir"]) !== run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    for (const step of mergeSteps({ pr, sha, repo, branch, worktree })) run("gh", step);
    console.error(`ship: #${pr} merged`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await ship(parseArgs(process.argv.slice(2)));
  } catch (error) {
    console.error(`ship: ${error.message}`);
    process.exitCode = 1;
  }
}
