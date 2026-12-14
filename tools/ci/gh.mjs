// The GitHub API through `gh`, shared by the evidence gates (release-gate.mjs, evidence.mjs). Node built-ins only.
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

/** `gh api <args>` parsed as JSON, retried. */
export const gh = (...args) => retried(() => JSON.parse(execFileSync("gh", ["api", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })));
