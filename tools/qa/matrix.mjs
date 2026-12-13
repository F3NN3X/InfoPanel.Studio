// The size matrix behind `report.mjs --matrix`: counts per panel, widget and kind, and the comparison with the committed baseline
// (`tests/qa/matrix-baseline.json`). Pure; no I/O.

/** The panels every widget is swept over: the 1920x550 strip, the two presets and the default 110 px cells (`QA_PANEL`). */
export const MATRIX_PANELS = ["1920x550/12x12/4,4", "1024x600/12x6", "600x1024/6x12", "1408x936/12x8/8,0"];

/** What is counted: the overflow kinds (a probe issue's sub-kind) and the four looks reads. */
export const MATRIX_KINDS = ["exceeds", "overlaps", "clipped", "bleeds", "truncated", "tiny", "wasted", "stacked"];

/**
 * A panel's frames (`report.mjs`' frames) as counts: widget -> kind -> how many findings of it its frames hold. A count of 0 is left
 * out, and the keys come out sorted, so the same run gives the same file.
 */
export function countFrames(frames) {
  const out = {};
  for (const f of frames) for (const x of [...(f.issues ?? []), ...(f.looks ?? [])]) if (MATRIX_KINDS.includes(x.kind)) ((out[f.module] ??= {})[x.kind] = (out[f.module]?.[x.kind] ?? 0) + 1);
  return Object.fromEntries(Object.keys(out).sort().map((w) => [w, Object.fromEntries(Object.keys(out[w]).sort().map((k) => [k, out[w][k]]))]));
}

/** The matrix: panel -> widget -> kind -> count. */
export const matrixOf = (framesByPanel) => Object.fromEntries(Object.entries(framesByPanel).map(([panel, frames]) => [panel, countFrames(frames)]));

/** Each count of a matrix as `[panel, widget, kind, n]`. */
const cells = (m) => Object.entries(m).flatMap(([p, ws]) => Object.entries(ws).flatMap(([w, ks]) => Object.entries(ks).map(([k, n]) => [p, w, k, n])));

/** The counts of `now` against `base`: `rose` where one went up (or is new), `fell` where one went down or went away. Each `{panel, widget, kind, was, now}`. */
export function compareMatrix(base, now) {
  const at = (m, p, w, k) => m[p]?.[w]?.[k] ?? 0;
  const rose = [];
  const fell = [];
  for (const [panel, widget, kind] of [...cells(now), ...cells(base)]) {
    const was = at(base, panel, widget, kind);
    const is = at(now, panel, widget, kind);
    const row = { panel, widget, kind, was, now: is };
    const list = is > was ? rose : is < was ? fell : null;
    if (list && !list.some((r) => r.panel === panel && r.widget === widget && r.kind === kind)) list.push(row);
  }
  return { rose, fell };
}

/** The key of the baseline that holds each panel's frame count (not a panel: a widget id never starts with `_`). */
export const FRAMES_KEY = "_frames";

/** Each panel's frame count in a run (`matrixFrames`). */
export const frameCounts = (framesByPanel) => Object.fromEntries(Object.entries(framesByPanel).map(([panel, frames]) => [panel, frames.length]));

/** A baseline file split into its counts and its recorded frame counts (none in a file cut before they were recorded). */
export const splitBaseline = ({ [FRAMES_KEY]: frames = {}, ...counts }) => ({ counts, frames });

/**
 * The frame counts of a run against the baseline's: `differ` where a panel's count is not the recorded one (frames the run did not read
 * make its counts look lower), `unrecorded` for a panel the baseline has no count for (re-cut to record it).
 */
export function compareFrames(base, now) {
  const differ = Object.entries(now).filter(([panel, n]) => panel in base && base[panel] !== n).map(([panel, n]) => ({ panel, was: base[panel], now: n }));
  const unrecorded = Object.keys(now).filter((panel) => !(panel in base));
  return { differ, unrecorded };
}

/** Counts per panel and kind, for a one-line read of a matrix. */
export const totals = (m) => Object.fromEntries(Object.entries(m).map(([p, ws]) => [p, Object.fromEntries(MATRIX_KINDS.map((k) => [k, Object.values(ws).reduce((n, ks) => n + (ks[k] ?? 0), 0)]))]));
