import { useEffect, useState, type ReactNode } from "react";
import type { Frame, QaUrl } from "@/qa/engine";
import { DesignNotes, type Settled } from "../DesignNotes";
import type { RightTab } from "../RightCard";
import type { StatusCounts } from "../filters";
import type { GroupHandlers } from "../Findings";
import type { MarkupDraft, MarkupTool } from "../MarkupOverlay";
import type { Picked } from "../PickLayer";
import type { StageView } from "../tone";
import type { Tweaks } from "../tweaks";
import { fx } from "./loaded";
import { sceneOf } from "./scene";

/**
 * Gate 1's design states (`design=<scene>`, `scene.ts`) as the page wears them: the fixtures' list counts, Sizes' fixture spans and zoom,
 * the fixture finding groups and note cards on the design widget, and the scenes that start with something done. All of it is here, so the
 * page (`index.tsx`) asks one host and holds no design state; with no scene every answer is "none" and nothing is built.
 */

// read once, as the page reads its URL: a scene is named in the address the page loaded with
export const SCENE = sceneOf(window.location.search);
const SPANS_GIVEN = new URLSearchParams(window.location.search).has("spans");

/** What the page hands the scenes that start with something done (`box`, `tweak`). */
export interface SceneStart {
  /** The selected frame's key now; "": none. */
  selected: () => string;
  /** Whether the notes are still loading (a note cannot be written before). */
  notesLoading: () => boolean;
  /** Opens the note composer on the selected frame (`n`). */
  noteKey: () => void;
  setTool: (tool: MarkupTool) => void;
  setPicked: (p: Picked) => void;
  tweaks: Tweaks;
}

/** The right card's tab a scene opens on: the proposal's is Claude's. */
export const SCENE_TAB: RightTab = SCENE === "proposal" ? "claude" : "findings";

/** What the right card gets on the design widget: its fixture groups, the note with a box (Notes tab) and the note with Claude's proposal (Claude tab). */
interface DesignFindings {
  groups: GroupHandlers;
  notes: ReactNode;
  claude: ReactNode;
  /** How many proposals the Claude node shows (waiting, not settled): the tab's count adds them. */
  claudeCount: number;
}

export interface DesignHost {
  on: boolean;
  /** The scene's list counts for the widgets it names; else none. */
  counts: (id: string) => StatusCounts | undefined;
  /** Sizes' spans: the fixture's panel spans, unless the address asks for its own or the classic list. */
  spans: (url: Pick<QaUrl, "classic">) => readonly [number, number][] | undefined;
  /** How many sizes come from the owner's screens, in the fixture; none: the frames say. */
  screenSizes?: number;
  /** Sizes' zoom (fit to the canvas, or 100 %): design only. */
  zoom: { fit?: boolean; onFit?: (fit: boolean) => void };
  /** The picker is on at the start (`picker`). */
  picking: boolean;
  /** The note box drawn at the start (`box`). */
  draft?: MarkupDraft;
  startChip: "accepted" | "all";
  copyOpen: boolean;
  /** The design widget's groups and note cards on Sizes, built only there; else none. */
  findings: (on: { widget?: string; canvas: string; frames: readonly Frame[]; view: StageView; draft?: MarkupDraft; selected: string; onSelectFrame: (key: string) => void }) => DesignFindings | undefined;
}

/** The design states of the page; `start` drives the scenes that open with something done. */
export function useDesign(start: () => SceneStart): DesignHost {
  const F = SCENE ? fx() : undefined;
  const [acceptedBy, setAcceptedBy] = useState<Readonly<Record<string, { reason: string }>>>(() => Object.fromEntries((F?.FIXTURE_GROUPS ?? []).filter((g) => g.accepted).map((g) => [g.id, g.accepted!])));
  const [fit, setFit] = useState(true);
  const [settled, setSettled] = useState<Settled>("");

  // the design scenes that start with something done: a note being marked up, an element picked with two tweaks applied
  useEffect(() => {
    if (SCENE !== "box" && SCENE !== "tweak") return;
    const timer = setInterval(() => {
      const n = start();
      if (SCENE === "box") {
        if (!n.selected() || n.notesLoading()) return;
        clearInterval(timer);
        n.noteKey();
        n.setTool("box");
        return;
      }
      const box = document.querySelector<HTMLElement>(`[data-qa2-box="${fx().DESIGN_WIDGET}@2x4"]`);
      const num = box?.querySelector<HTMLElement>('[data-part="num"]');
      const card = box?.querySelector<HTMLElement>('[data-part="card"]');
      if (!box || !num || !card) return;
      clearInterval(timer);
      n.setPicked({ el: num, box });
      const size = Math.round(parseFloat(getComputedStyle(num).fontSize));
      n.tweaks.apply({ el: num, box }, "font-size", { "font-size": `${size + 4}px` }, `${size + 4} px`);
      n.tweaks.apply({ el: card, box }, "gap", { gap: "2px" }, "2 px");
    }, 150);
    return () => clearInterval(timer);
  }, []);

  return {
    on: !!F,
    counts: (id) => F?.FIXTURE_COUNTS[id],
    spans: (url) => (F && !url.classic && !SPANS_GIVEN ? F.FIXTURE_PANEL_SPANS : undefined),
    screenSizes: F?.FIXTURE_SCREEN_SIZES,
    zoom: F ? { fit, onFit: setFit } : {},
    picking: SCENE === "picker",
    draft: SCENE === "box" ? { frameKey: F!.FIXTURE_NOTE_BOX.frameKey, box: F!.FIXTURE_NOTE_BOX } : undefined,
    startChip: SCENE === "accepted" ? "accepted" : "all",
    copyOpen: SCENE === "copy",
    findings: ({ widget, canvas, frames, view, draft, selected, onSelectFrame }) => {
      // one card per cause comes from the engine, except on the design widget in a design scene: its fixture groups
      if (!F || widget !== F.DESIGN_WIDGET || canvas !== "sizes") return undefined;
      const items = F.FIXTURE_GROUPS.map((g) => ({ ...g, accepted: acceptedBy[g.id] }));
      return {
        groups: { items, selectedFrame: selected, onSelectFrame, onAccept: (g, reason) => setAcceptedBy((a) => ({ ...a, [g.id]: { reason } })), onReopen: (g) => setAcceptedBy(({ [g.id]: _, ...rest }) => rest) },
        notes: <DesignNotes part="box" frames={frames} view={view} box={draft?.box ? { frameKey: draft.frameKey, ...draft.box } : undefined} onSelectFrame={onSelectFrame} settled={settled} onSettle={setSettled} />,
        claudeCount: settled === "" && frames.some((f) => f.key === `${f.widget}@${F.FIXTURE_PROPOSAL_NOTE.key}` && !f.below) ? 1 : 0,
        claude: <DesignNotes part="proposal" frames={frames} view={view} onSelectFrame={onSelectFrame} settled={settled} onSettle={setSettled} />,
      };
    },
  };
}
