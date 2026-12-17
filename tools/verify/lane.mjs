#!/usr/bin/env node
// verify's cargo lane: the checks marked `"lane": "cargo"` in tests/feature-map.json run one after another in this
// process while tools/verify.mjs runs the rest beside them. They share nothing with the browser checks but the CPU, so
// on a dev machine the Rust tests no longer wait for e2e. Its own CARGO_TARGET_DIR keeps cargo from relinking the
// debug sidegrid-server the e2e scratch servers are running (Windows refuses to replace a running exe), and it takes a
// quarter of the cores. Never in CI: a 4 vCPU runner has no room for both.
//   node tools/verify/lane.mjs <spec.json>   spec: { steps: [{ id, cmd, cwd, notRunExit, needs }], log, out, keepGoing, token, expected }
// Output goes to `log` (and the worker's own stderr to `log`.stderr); the results go to `out` as an envelope
// { version, token, expected, results: [{ id, status, ms }], done }, written whole and renamed into place after each step,
// `done: true` only at the end. The parent (startLaneWorker, then settleLane in results.mjs) accepts nothing it cannot
// prove: a crash, a signal, a truncated or missing file, a missing or duplicate id all make the checks `incomplete`.
import { spawn as spawnProcess, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LANE_VERSION } from "./results.mjs";

const SELF = fileURLToPath(import.meta.url);

export const LANE = "cargo";

/** The ids of the steps that go to the lane: runnable here, marked for it, and only when something else runs beside them. */
export function laneIds(steps, checks, { ci }) {
  if (ci) return new Set();
  const runnable = steps.filter((step) => step.cmd && step.status !== "not-run");
  const lane = runnable.filter((step) => checks[step.id]?.lane === LANE);
  return lane.length && lane.length < runnable.length ? new Set(lane.map((step) => step.id)) : new Set();
}

/**
 * The planned main-line steps the lane waits for: what its checks name in `after`, because they write files the lane's
 * commands read (settings-build empties src-tauri/pages/app, which the app crate embeds as it compiles). Unlike `needs`,
 * `after` only orders: it never adds a check to the plan.
 */
export function laneWaitsFor(steps, ids, checks) {
  const named = new Set([...ids].flatMap((id) => checks[id]?.after ?? []));
  return new Set(steps.filter((step) => step.cmd && step.status !== "not-run" && named.has(step.id) && !ids.has(step.id)).map((step) => step.id));
}

/** Run the spec's steps in order, stopping at the first failure unless keepGoing; returns the results. */
export function runLane(spec, spawn = spawnSync) {
  const expected = spec.expected ?? spec.steps.map((step) => step.id);
  const results = [];
  const emit = (done, error) => {
    const tmp = `${spec.out}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: LANE_VERSION, token: spec.token ?? null, expected, results, done, ...(error ? { error: String(error) } : {}) }));
    fs.renameSync(tmp, spec.out);
  };
  let fd;
  try {
    fd = fs.openSync(spec.log, "w");
    let stopped = false;
    for (const step of spec.steps) {
      const blocker = (step.needs ?? []).find((id) => results.some((r) => r.id === id && (r.status === "failed" || r.status === "skipped")));
      if (stopped || blocker) {
        results.push({ id: step.id, status: "skipped", ms: 0, reason: blocker ? `needs ${blocker}` : "stopped: an earlier check failed" });
        continue;
      }
      const started = Date.now();
      fs.writeSync(fd, `\n== ${step.id}: ${step.cmd}\n`);
      const run = spawn(step.cmd, { cwd: step.cwd, shell: true, stdio: ["ignore", fd, fd] });
      const notRun = run.status !== 0 && run.status === step.notRunExit;
      const status = run.status === 0 ? "passed" : notRun ? "not-run" : "failed";
      results.push({ id: step.id, status, ms: Date.now() - started });
      if (status === "failed" && !spec.keepGoing) stopped = true;
      emit(false);
    }
    emit(true);
    return results;
  } catch (error) {
    // Say how far it got and why it stopped, then fail the process: the parent will not take this for a finished run.
    try {
      emit(false, error?.stack ?? error);
    } catch {}
    throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * Start the worker beside the other checks. `done` resolves once with what the parent needs to settle the lane
 * ({ token, expected, raw, exit: { code, signal, error }, parentStopped }); `stop()` ends it early (a failure elsewhere).
 */
export function startLaneWorker({ spec, specFile, env, cwd, workerPath = SELF, spawn = spawnProcess }) {
  const token = randomUUID();
  const expected = spec.steps.map((step) => step.id);
  fs.mkdirSync(path.dirname(specFile), { recursive: true });
  fs.rmSync(spec.out, { force: true });
  fs.rmSync(`${spec.out}.tmp`, { force: true });
  fs.writeFileSync(specFile, JSON.stringify({ ...spec, token, expected }));
  const errFd = fs.openSync(`${spec.log}.stderr`, "w");
  let child;
  let stopped = false;
  const done = new Promise((resolve) => {
    let settled = false;
    const finish = (exit) => {
      if (settled) return;
      settled = true;
      let raw = null;
      try {
        raw = fs.readFileSync(spec.out, "utf8");
      } catch {}
      resolve({ token, expected, raw, exit, parentStopped: stopped });
    };
    try {
      child = spawn(process.execPath, [workerPath, specFile], { cwd, env, stdio: ["ignore", "ignore", errFd], detached: process.platform !== "win32" });
    } catch (error) {
      finish({ code: null, signal: null, error: error.message });
      return;
    }
    child.on("error", (error) => finish({ code: null, signal: null, error: error.message }));
    child.on("close", (code, signal) => finish({ code, signal }));
  });
  fs.closeSync(errFd);
  const stop = () => {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    stopped = true;
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGKILL");
  };
  return { done, stop, token, expected };
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  runLane(JSON.parse(fs.readFileSync(process.argv[2], "utf8")));
}
