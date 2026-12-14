// What a verify run made of its checks' results. Pure, Node built-ins only. A check with a command is `passed`, `failed`,
// `not-run` (it can't run on this platform) or, when no single valid result for it exists, `incomplete`: the cargo lane
// worker crashed or was signalled, its result file is missing, empty, truncated or from another run, or an id is missing,
// duplicated or unknown. `skipped` is for what was planned not to run (a step without a command) and for what stopped
// after a failure that already fails the run. Absence is never read as a skip.

import { EXIT, exitCodeFor } from "./plan.mjs";

export const LANE_VERSION = 1;
const RESULT_STATUSES = new Set(["passed", "failed", "not-run", "skipped"]);

const incomplete = (id, reason) => ({ id, status: "incomplete", ms: 0, reason });
const exitText = (exit) => (exit?.error ? `could not start (${exit.error})` : exit?.signal ? `killed by ${exit.signal}` : `exited ${exit?.code ?? "without a code"}`);

/** The envelope the lane worker writes, parsed; null when it is not one this run's worker wrote. */
function readEnvelope(raw, token) {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  try {
    const envelope = JSON.parse(raw);
    if (envelope?.version !== LANE_VERSION || envelope.token !== token || !Array.isArray(envelope.results)) return null;
    return envelope;
  } catch {
    return null;
  }
}

/**
 * The results of one lane run, one per expected id, and the problems found.
 *   `raw`: the text of the result file, or null; `exit`: { code, signal, error } of the worker process;
 *   `parentStopped`: the parent killed the worker because another check failed (`mainFailed`: one did);
 *   `keepGoing`: the lane ran every step whatever failed (so it writes no skip of its own).
 */
export function settleLane({ token, expected, raw, exit, parentStopped = false, mainFailed = false, keepGoing = false }) {
  const problems = [];
  const envelope = readEnvelope(raw, token);
  const clean = !exit?.error && !exit?.signal && exit?.code === 0;
  const explainedStop = parentStopped && mainFailed;
  if (!envelope && !explainedStop) problems.push(raw == null ? "the lane wrote no result file" : raw.trim() === "" ? "the lane's result file is empty" : "the lane's result file is truncated, corrupt or from another run");
  if (!explainedStop && !parentStopped && (!clean || (envelope && envelope.done !== true))) problems.push(`the lane worker ${clean ? "stopped before it finished" : exitText(exit)}`);

  const byId = new Map();
  const bad = new Set();
  for (const entry of envelope?.results ?? []) {
    const id = entry?.id;
    if (!expected.includes(id)) {
      problems.push(`the lane reported unknown check ${JSON.stringify(id)}`);
    } else if (byId.has(id) || bad.has(id)) {
      problems.push(`the lane reported ${id} more than once (duplicate)`);
      byId.delete(id);
      bad.add(id);
    } else if (!RESULT_STATUSES.has(entry.status)) {
      problems.push(`the lane reported ${id} with unknown status ${JSON.stringify(entry.status)}`);
      bad.add(id);
    } else byId.set(id, entry);
  }

  let failedBefore = false;
  const results = expected.map((id) => {
    const entry = byId.get(id);
    if (bad.has(id)) return incomplete(id, "no single valid result");
    if (!entry) {
      if (parentStopped && (mainFailed || failedBefore)) return { id, status: "skipped", ms: 0, reason: "stopped: another check failed" };
      problems.push(`${id} has no result from the lane`);
      return incomplete(id, "no result from the lane");
    }
    if (entry.status === "skipped" && (!failedBefore || (keepGoing && !String(entry.reason).startsWith("needs ")))) {
      problems.push(`the lane skipped ${id} without an earlier failure`);
      return incomplete(id, "skipped with no failure before it");
    }
    if (entry.status === "failed") failedBefore = true;
    return entry.status === "skipped" ? { id, status: "skipped", ms: entry.ms ?? 0, reason: "stopped: an earlier check failed" } : { ...entry, id, ms: entry.ms ?? 0 };
  });
  return { results, problems };
}

/** The exit code of a lane's (or a whole run's) settled results: a recorded problem fails the run even when every result is valid. */
export const runExit = ({ results, problems }, options) => {
  const code = exitCodeFor(results, options);
  return code === EXIT.ok && problems.length ? EXIT.failed : code;
};

/**
 * The run's checks in the plan's order. A step with no command is a planned skip; a step with one and no result is
 * incomplete, never skipped.
 */
export function reconcile(steps, byId) {
  const problems = [];
  const checks = steps.map((step) => {
    const result = byId.get(step.id);
    if (result) return result;
    if (!step.cmd) return { id: step.id, status: "skipped", ms: 0, planned: true, reason: step.reason ?? "planned: nothing to run" };
    problems.push(`${step.id} has no result`);
    return incomplete(step.id, "no result");
  });
  return { checks, problems };
}
