import type { StatusTone } from "@/components/ui/status-chip";

export interface SaveFacts {
  /** Edits the server does not have yet. */
  pending: boolean;
  /** The last push could not reach the server; edits stay in this browser. */
  offline: boolean;
  /** A newer version saved the server copy: nothing is pushed until a reload. */
  refused: boolean;
  /** The edits use files that were deleted from the server: refused until they are back, replaced or given up. `"unchecked"`: the server could not tell. */
  missing?: boolean | "unchecked";
  /** The server takes edits from its own computer only. */
  readOnly: boolean;
  /** Displays showing this screen now. */
  displays: number;
}

export interface SaveChip {
  tone: StatusTone;
  text: string;
  /** The reason, with the way out. */
  tip: string;
}

const NOW = "Ctrl+S saves now";

/**
 * The top bar's saved state (P-1): the autosave's answer, worst first, so a refusal is never hidden behind Saved.
 * Green only while something is live on a display (rules §1, the live LED).
 */
export function saveChip({ pending, offline, refused, missing, readOnly, displays }: SaveFacts): SaveChip {
  if (refused) return { tone: "danger", text: "Not saved · newer config", tip: "A newer version of the app saved this dashboard, so edits here are not sent. Reload to keep editing." };
  if (readOnly) return { tone: "warn", text: "Read only · edits refused", tip: "This server takes edits from its own computer only. Change it in Settings › Server." };
  if (missing === "unchecked") return { tone: "danger", text: "Not saved · files not checked", tip: "The server can't check right now whether a file your edits use was deleted. The notice at the top says how to go on." };
  if (missing) return { tone: "danger", text: "Not saved · file missing", tip: "Your edits use a file that was deleted from the server. The notice at the top says where, and how to go on." };
  if (offline) return { tone: "warn", text: "Offline · retrying", tip: `Studio retries while this page is open. If another editor saves first, export your draft. ${NOW}` };
  if (pending) return { tone: "warn", text: "Unsaved changes", tip: `Saving to the dashboard server. ${NOW}` };
  // The count lives in the status card and the page bar's screen icon: the chip says Saved, green while a display is showing it.
  if (displays > 0) return { tone: "ok", text: "Saved", tip: `All changes saved, live on ${displays} ${displays === 1 ? "display" : "displays"}. ${NOW}` };
  return { tone: "neutral", text: "Saved", tip: `All changes saved. ${NOW}` };
}
