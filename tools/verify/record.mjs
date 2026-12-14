// The record of the last `verify` run (.cache/verify/last.json, gitignored) and the freshness check built on it.
import fs from "node:fs";
import path from "node:path";
import { EXIT, exitCodeFor } from "./plan.mjs";

export const RECORD_FILE = ".cache/verify/last.json";
/** The record's contract: checks with one valid result each, `expected` (every id that had a command), `problems`. */
export const RECORD_SCHEMA = 2;
const CHECK_STATUSES = new Set(["passed", "failed", "not-run", "skipped", "incomplete"]);

export function readRecord(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, RECORD_FILE), "utf8"));
  } catch {
    return null;
  }
}

export function writeRecord(root, record) {
  const file = path.join(root, RECORD_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
}

/** Whether a record still describes the tree: "fresh-pass", "fresh-fail" (same tree, exited non-zero) or "stale". */
export function freshness(record, current) {
  if (!record || record.head !== current.head || record.tree !== current.tree) return "stale";
  return record.exit === EXIT.ok ? "fresh-pass" : "fresh-fail";
}

/**
 * Whether a record is a complete, self-consistent account of a run: one result per expected id, no incomplete or unknown
 * status, every skip planned (or a stop after a failure, in a run that failed), no recorded problems, and an exit its
 * checks give. A record from before this contract has no schema and is not valid: uncertain means run again.
 */
export function validateRecord(record) {
  const no = (reason) => ({ ok: false, reason });
  if (!record || record.schema !== RECORD_SCHEMA) return no("the record predates the result contract, so it is stale");
  if (!Array.isArray(record.checks) || !Array.isArray(record.expected)) return no("the record is malformed");
  if (record.problems?.length) return no(`the run recorded problems: ${record.problems.join("; ")}`);
  const seen = new Set();
  for (const check of record.checks) {
    if (seen.has(check.id)) return no(`duplicate result for ${check.id}`);
    seen.add(check.id);
    if (!CHECK_STATUSES.has(check.status)) return no(`${check.id} has unknown status ${JSON.stringify(check.status)}`);
    if (check.status === "incomplete") return no(`${check.id} is incomplete: no valid result`);
    const stopped = /^(stopped|needs )/.test(check.reason ?? "") && record.exit !== EXIT.ok;
    if (check.status === "skipped" && check.planned !== true && !stopped) return no(`${check.id} was skipped without being planned`);
  }
  for (const id of record.expected) if (!seen.has(id)) return no(`no result for expected check ${id}`);
  if (record.exit === EXIT.ok && exitCodeFor(record.checks, { allowIncomplete: true }) !== EXIT.ok) return no("the recorded exit does not match its checks");
  return { ok: true };
}

/** `freshness`, except that a record that is not valid is stale however it exited: it never reads fresh-pass. */
export function checkedFreshness(record, current) {
  const state = freshness(record, current);
  return state === "fresh-pass" && !validateRecord(record).ok ? "stale" : state;
}

/** `base` in a record whose run diffed against the last passing run's commit, and the refs that mean the whole branch. */
export const SINCE_LAST_PASS = "the last passing verify";
export const BRANCH_BASES = ["origin/main", "main"];

/**
 * The commit a run diffs against when no `--base` is given: the last passing run's (`okHead`) while HEAD still descends
 * from it, so a run checks what changed since then and not the whole branch again. Null (the merge base with
 * origin/main) for `--full`, in CI, without such a record, or after a rebase.
 */
export function incrementalBase(record, { full, ci, isAncestor }) {
  // A record from before the result contract is not trusted for its okHead either: the run that earned it may have read
  // missing lane results as skipped. It falls back to the merge base, as with no record.
  const ok = record?.schema === RECORD_SCHEMA ? record.okHead : null;
  return !full && !ci && ok && isAncestor(ok) ? ok : null;
}

/** The okHead a run that proves nothing leaves in place: the previous record's, only if that record is from the result contract (a schema-1 okHead may have been earned by the old lane bug). */
const keptOkHead = (previous) => (previous?.schema === RECORD_SCHEMA ? (previous.okHead ?? null) : null);

/**
 * The `okHead` a run leaves behind: its own commit when it passed with nothing left unrun, on everything since the last
 * passing run or more (not `--fast`, which proves less, and not a narrower `--base`). Otherwise the one before it.
 */
export function nextOkHead(previous, { head, mode, base, exit, checks }) {
  const covers = mode === "full" || base === SINCE_LAST_PASS || BRANCH_BASES.includes(base);
  const proven = exit === EXIT.ok && mode !== "fast" && covers && checks.every((check) => check.status !== "not-run" && check.status !== "incomplete");
  return proven ? head : keptOkHead(previous);
}

/** `nextOkHead`, but only for a valid record: an incomplete or inconsistent run leaves the base where it was. */
export const okHeadAfter = (previous, ran) => (validateRecord(ran).ok ? nextOkHead(previous, ran) : keptOkHead(previous));

/** The exit code of `--check-fresh`: 0, 1 and 4. */
export const freshnessExit = (state) => ({ "fresh-pass": EXIT.ok, "fresh-fail": EXIT.failed, stale: EXIT.stale })[state];
