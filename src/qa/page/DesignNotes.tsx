import type { Frame } from "@/qa/engine";
import type { NoteBox } from "./design/fixtures";
import { fx } from "./design/loaded";
import { ACTION } from "./Notes";
import { ProposalCard } from "./ProposalCard";
import type { StageView } from "./tone";

/** What a fixture proposal was done with. */
export type Settled = "" | "confirmed" | "rejected";

interface DesignNotesProps {
  /** The note with a box on its frame goes in the Notes tab, the one with the agent's proposal in the agent tab. */
  part: "box" | "proposal";
  frames: readonly Frame[];
  view: StageView;
  /** The box on the frame (the one drawn, or the fixture's). */
  box?: NoteBox;
  onSelectFrame: (key: string) => void;
  settled: Settled;
  onSettle: (settled: Settled) => void;
}

const CARD = "rounded-ui-md border border-ui-subtle bg-ui-panel";

/**
 * FIXTURE note cards for the design states: a note with a box drawn on its frame (4.2) and a note with the agent's proposal showing the
 * before and after (4.6). The real ones come from the notes file with V3 (markup) and V4 (proof); these are what they will look like.
 */
export function DesignNotes({ part, frames, view, box, onSelectFrame, settled, onSettle: setSettled }: DesignNotesProps) {
  const proofFrame = frames.find((f) => f.key === `${f.widget}@${fx().FIXTURE_PROPOSAL_NOTE.key}` && !f.below);
  const boxFrame = box && frames.find((f) => f.key === box.frameKey);
  return (
    <>
      {part === "box" && boxFrame && (
        <li data-qa2-design-note="box" className={CARD}>
          <button type="button" aria-label={`Note on ${boxFrame.span.cols}x${boxFrame.span.rows}, with a box drawn on the frame`} onClick={() => onSelectFrame(boxFrame.key)} className="flex w-full flex-col gap-0.5 rounded-ui-md p-2 text-left hover:bg-ui-hover">
            <span className="flex items-center gap-1.5 text-caption font-medium text-ui-1">
              <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-ui-accent" />
              Note · <span className="font-normal text-ui-2">{boxFrame.span.cols}x{boxFrame.span.rows}</span>
              <span className="ml-auto rounded-full border border-ui-strong px-1.5 text-nano font-normal text-ui-2">box on frame</span>
            </span>
            <span className="text-caption text-ui-2">The label sits too close to the top edge: give it room.</span>
            <span className="font-ui-mono text-nano text-ui-3">seen at MyDefault 1920x550 · {Math.round(boxFrame.px.w)}×{Math.round(boxFrame.px.h)} px</span>
          </button>
        </li>
      )}
      {part === "proposal" && proofFrame && settled !== "confirmed" && (
        <li data-qa2-design-note="proposal" className={CARD}>
          <span className="flex flex-col gap-0.5 p-2">
            <span className="flex items-center gap-1.5 text-caption font-medium text-ui-1">
              <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-ui-accent" />
              Note · <span className="font-normal text-ui-2">{fx().FIXTURE_PROPOSAL_NOTE.key}</span>
              <span className="ml-auto rounded-full border border-ui-accent/50 px-1.5 text-nano font-normal text-ui-2">Agent says fixed</span>
            </span>
            <span className="text-caption text-ui-2">{fx().FIXTURE_PROPOSAL_NOTE.text}</span>
            <span className="font-ui-mono text-nano text-ui-3">seen at {fx().FIXTURE_PROPOSAL_NOTE.at}</span>
          </span>
          {settled === "rejected" ? (
            <span className="flex items-center gap-2 px-2 pb-2 text-micro text-ui-2">
              Kept open.
              <button type="button" className={ACTION} onClick={() => setSettled("")}>
                Show the proof again
              </button>
            </span>
          ) : (
            <ProposalCard frame={proofFrame} view={view} onConfirm={() => setSettled("confirmed")} onReject={() => setSettled("rejected")} />
          )}
        </li>
      )}
      {part === "proposal" && settled === "confirmed" && (
        <li data-qa2-design-note="confirmed" className={`${CARD} flex items-center gap-2 p-2 text-micro text-ui-2`}>
          Marked fixed (fixture: nothing was written).
          <button type="button" className={ACTION} onClick={() => setSettled("")}>
            Undo
          </button>
        </li>
      )}
    </>
  );
}
