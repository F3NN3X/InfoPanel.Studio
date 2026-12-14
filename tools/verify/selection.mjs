// A unit-test selection carried by a manifest file instead of the command line (F-023): the plan writes
// `.cache/verify/selection-<check>-<hash>.json`, the command names only that path, and vite.config.ts and
// tools/verify/run-vitest.mjs read it back. Node built-ins only (vite.config.ts imports this file).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const SELECTION_ENV = "VERIFY_UNIT_MANIFEST";
export const SELECTION_DIR = ".cache/verify";
const VERSION = 1;

/** A selection's identity: its mode and exact paths. The same selection always gets the same hash and file name. */
export function selectionHash({ mode, tests, related }) {
  return crypto.createHash("sha256").update(JSON.stringify({ mode, tests, related })).digest("hex").slice(0, 12);
}

/** The manifest for a selection. `mode`: "exact" (just `tests`, through vite.config) or "related" (Vitest's `related`: tests plus sources). */
export function makeSelection({ check, mode, tests, related = [] }) {
  const body = { mode, tests: [...tests], related: [...related] };
  const hash = selectionHash(body);
  return { version: VERSION, check, ...body, hash, path: `${SELECTION_DIR}/selection-${check}-${hash}.json` };
}

/** What is wrong with a parsed manifest (empty when it is usable). Paths must be repo-relative with forward slashes. */
export function selectionProblems(sel) {
  if (!sel || typeof sel !== "object" || Array.isArray(sel)) return ["the manifest is not an object"];
  const found = [];
  if (sel.version !== VERSION) found.push(`version ${JSON.stringify(sel.version)}, expected ${VERSION}`);
  if (sel.mode !== "exact" && sel.mode !== "related") found.push(`mode ${JSON.stringify(sel.mode)} is neither exact nor related`);
  for (const key of ["tests", "related"]) {
    if (!Array.isArray(sel[key])) {
      found.push(`\`${key}\` is not a list`);
      continue;
    }
    for (const file of sel[key]) {
      if (typeof file !== "string" || !file) found.push(`\`${key}\` has a non-string or empty entry`);
      else if (path.isAbsolute(file) || /^[a-zA-Z]:/.test(file) || file.includes("\\") || file.split("/").includes("..")) found.push(`\`${key}\` entry "${file}" is not a repo-relative forward-slash path`);
    }
    if (Array.isArray(sel[key]) && new Set(sel[key]).size !== sel[key].length) found.push(`\`${key}\` lists a file twice`);
  }
  if (sel.mode === "exact" && Array.isArray(sel.tests) && sel.tests.length === 0) found.push("an exact selection with no tests (an empty selection is not \"everything\")");
  if (found.length === 0 && sel.hash !== selectionHash(sel)) found.push("the hash does not match the content (edited or truncated)");
  return found;
}

/** Read and validate a manifest; throws with every problem named (callers fail closed). */
export function readSelection(file) {
  let sel;
  try {
    sel = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`selection manifest ${file} cannot be read: ${error.message}`);
  }
  const found = selectionProblems(sel);
  if (found.length) throw new Error(`selection manifest ${file} is invalid: ${found.join("; ")}`);
  return sel;
}

/** Write a manifest under `root`; throws when it cannot be written. */
export function writeSelection(root, sel) {
  const file = path.join(root, sel.path);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(sel, null, 1)}\n`);
  return file;
}

/** The planned files that must be collected: the manifest's tests that exist and are not quarantined. */
export function expectedFiles(sel, { exists, quarantined = [] }) {
  const held = new Set(quarantined);
  return sel.tests.filter((file) => exists(file) && !held.has(file));
}

/**
 * Planned against collected, as a verdict. `collected` is a list of `{ file, project }` (one entry per file and project).
 * Omitted = expected but not collected; unexpected = collected but not expected; duplicated = collected more than once.
 */
export function compareSelection(expected, collected) {
  const count = new Map();
  for (const { file } of collected) count.set(file, (count.get(file) ?? 0) + 1);
  const want = new Set(expected);
  return {
    omitted: expected.filter((file) => !count.has(file)),
    unexpected: [...count.keys()].filter((file) => !want.has(file)),
    duplicated: [...count].filter(([, n]) => n > 1).map(([file]) => file),
  };
}

export const isIdentical = (verdict) => !verdict.omitted.length && !verdict.unexpected.length && !verdict.duplicated.length;

/**
 * Writes the manifest of every planned step that carries a selection. A manifest that cannot be written turns that step into
 * the whole suite, with the reason (never into a command that would find no manifest). Returns the steps.
 */
export function materializeSelections(steps, map, root, write = writeSelection) {
  return steps.map((step) => {
    if (!step.selection || !step.cmd) return step;
    try {
      write(root, step.selection);
      return step;
    } catch (error) {
      const check = map.checks[step.id];
      const reason = `the selection manifest could not be written (${error.code ?? error.message})`;
      const { selection: _dropped, files: _files, ...rest } = step;
      return { ...rest, cmd: check.fullCmd, fallback: { reason, files: null, estimatedSeconds: check.fullSeconds ?? null }, note: `whole suite: ${reason}${check.fullSeconds ? `, about ${check.fullSeconds} s` : ""}` };
    }
  });
}
