// How an update check reads (F-016): the server's per-package outcomes and totals, in short factual sentences. "Up to date" is
// said only of a complete answer that checked something; an answer that lacks results or totals is unknown, never current.
import type { UpdateCheck, UpdateResult } from "./marketplace-api";

export interface CheckDescription {
  text: string;
  /** The updates that failed, each with its reason: what Retry acts on. */
  failed: UpdateResult[];
  /** The answer was complete and every package it checked is current. */
  upToDate: boolean;
  /** A failure, or no answer: the toast is kept up longer. */
  error: boolean;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const reasonOf = (r: UpdateResult) => r.error ?? r.reason ?? "no reason given";

export function describeCheck(check: UpdateCheck | null | undefined): CheckDescription {
  const none = { failed: [], upToDate: false };
  if (check?.error) return { ...none, text: `Couldn't check for updates: ${check.error}`, error: true };
  const sum = check?.summary;
  if (!check || !Array.isArray(check.results) || !sum) return { ...none, text: "Couldn't tell whether anything is out of date", error: true };
  const failed = check.results.filter((r) => r.status === "failed");
  const waiting = sum.available + sum.needsApproval;
  const waitingText = waiting ? `${plural(waiting, "update")} waiting for you` : "";
  if (failed.length) {
    const [first, ...rest] = failed;
    const lead = sum.updated ? [`Updated ${sum.updated}`] : [];
    const text = [...lead, `${failed.length} failed: ${first.title} (${reasonOf(first)})${rest.length ? ` and ${rest.length} more` : ""}`, waitingText].filter(Boolean).join(", ");
    return { failed, upToDate: false, error: true, text };
  }
  if (!sum.complete) return { ...none, error: true, text: "Themely's catalog isn't current: nothing can update now" };
  if (sum.updated) return { ...none, error: false, text: [`Updated ${plural(sum.updated, "package")}`, waitingText].filter(Boolean).join(", ") };
  if (waiting) return { ...none, error: false, text: waitingText };
  if (!sum.checked) return { ...none, error: false, text: "Nothing from Themely to check" };
  if (sum.skipped) {
    const first = check.results.find((r) => r.status === "skipped");
    return { ...none, error: false, text: `${sum.current} up to date, ${sum.skipped} not checked${first ? `: ${first.title} (${reasonOf(first)})` : ""}` };
  }
  return { failed: [], upToDate: true, error: false, text: "Everything is up to date" };
}
