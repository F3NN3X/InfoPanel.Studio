// The GitHub API through `gh`, shared by the evidence gates (release-gate.mjs, evidence.mjs). Node built-ins only.
// EVIDENCE_GH / EVIDENCE_GH_ARGS (a JSON array of leading arguments) replace the `gh` binary: tests point them at a fake (not in CI).
import { execFileSync } from "node:child_process";

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** `fn()`, tried again after each delay (ms) while it throws; the last attempt's error is thrown. A 5xx or a secondary rate limit passes. */
export function retried(fn, delays = [2000, 5000], sleep = sleepSync) {
  for (const delay of delays) {
    try {
      return fn();
    } catch {
      sleep(delay);
    }
  }
  return fn();
}

/**
 * The binary behind `gh api`: `gh`, or EVIDENCE_GH with EVIDENCE_GH_ARGS (JSON, leading arguments) for tests. Ignored in GitHub
 * Actions and CI, so the release gate and the nightly's check can never be pointed at a fake there.
 */
export function ghBinary(env = process.env) {
  if (env.GITHUB_ACTIONS || env.CI || !env.EVIDENCE_GH) return { bin: "gh", lead: [] };
  return { bin: env.EVIDENCE_GH, lead: env.EVIDENCE_GH_ARGS ? JSON.parse(env.EVIDENCE_GH_ARGS) : [] };
}

/** `gh api <args>` parsed as JSON; each call is cut off after `timeoutMs` and retried after each of `delays`. */
export const makeGh = ({ delays = [2000, 5000], timeoutMs = 30000 } = {}) => (...args) =>
  retried(
    () => {
      const { bin, lead } = ghBinary();
      return JSON.parse(execFileSync(bin, [...lead, "api", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs, maxBuffer: 1 << 26 }));
    },
    delays,
  );

export const gh = makeGh();
