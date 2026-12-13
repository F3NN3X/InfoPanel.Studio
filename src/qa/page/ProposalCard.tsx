import { useEffect, useRef, useState } from "react";
import type { Frame } from "@/qa/engine";
import { FrameBox } from "./FrameBox";
import type { Proof, TweakChange } from "./design/fixtures";
import { fx } from "./design/loaded";
import { ACTION } from "./Notes";
import type { StageView } from "./tone";

/** How far the "after" draws the value larger than the "before": a proposal's change, as fixture until V4 captures a real after. */
const GROW_PX = 4;
/** The card's width in px: the frame is scaled to it. */
const WIDTH = 276;

interface BeforeAfterProps {
  frame: Frame;
  view: StageView;
  /** The "after" draws `change` over the part `data-part="num"`; unset: it draws as the before. */
  afterCss?: string;
}

/**
 * The before and after of one frame in one box (4.6): the widget as it was and as it is now, split by a slider (a range input, so the
 * keyboard moves it). Both are the real widget drawn from the page, here: V4's proof gives two captured images in their place.
 */
export function BeforeAfter({ frame, view, afterCss }: BeforeAfterProps) {
  const [at, setAt] = useState(50);
  const k = Math.min(1, WIDTH / frame.px.w);
  const none = () => undefined;
  const side = (tag: "before" | "after") => <FrameBox frame={{ ...frame, key: `${frame.key}|${tag}` }} data={view.data} appearance={view.appearance} settings={view.settings} revision={view.revision(frame.widget)} onBox={none} />;
  return (
    <div data-qa2-before-after="" className="flex flex-col gap-1">
      <span aria-hidden className="flex justify-between font-ui-mono text-nano text-ui-3" style={{ maxWidth: frame.px.w * k }}>
        <span>Before</span>
        <span>After</span>
      </span>
      <div className="relative overflow-hidden rounded-ui-sm bg-zinc-950" style={{ width: frame.px.w * k, height: frame.px.h * k }}>
        <div style={{ width: frame.px.w, height: frame.px.h, transform: `scale(${k})`, transformOrigin: "0 0" }}>{side("before")}</div>
        <div data-qa2-after="" className="absolute left-0 top-0 bg-zinc-950" style={{ width: frame.px.w, height: frame.px.h, transform: `scale(${k})`, transformOrigin: "0 0", clipPath: `inset(0 0 0 ${at}%)` }}>
          {afterCss && <style>{`[data-qa2-after] [data-part="num"]{${afterCss}}`}</style>}
          {side("after")}
        </div>
        <span aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-white/80" style={{ left: `${at}%` }} />
      </div>
      <input type="range" min={0} max={100} value={at} aria-label="Before and after: how much of the frame shows the change" data-qa2-slider="" onChange={(e) => setAt(Number(e.target.value))} className="w-full accent-ui-accent" style={{ maxWidth: frame.px.w * k }} />
    </div>
  );
}

interface ProposalCardProps {
  frame: Frame;
  view: StageView;
  proof?: Proof;
  onConfirm: () => void;
  onReject: () => void;
}

/**
 * A note with the agent's proposal (4.6): the before and after of the frame it is on in a slider, the one-line diff ("1 finding gone ·
 * num: font-size 26 → 30 px · no new findings") and Confirm and Reject. The font-size change is read from the real "before" and the
 * "after" draws it larger by `GROW_PX`: the findings counts are fixture.
 */
export function ProposalCard({ frame, view, proof = fx().FIXTURE_PROOF, onConfirm, onReject }: ProposalCardProps) {
  const probe = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<number>();
  // the widget draws lazily: read the value's size once it is there
  useEffect(() => {
    const read = () => {
      const num = probe.current?.querySelector<HTMLElement>('[data-qa2-box$="|before"] [data-part="num"]');
      if (num) setSize(Math.round(parseFloat(getComputedStyle(num).fontSize) * 10) / 10);
      return !!num;
    };
    if (read()) return;
    const timer = setInterval(() => read() && clearInterval(timer), 100);
    return () => clearInterval(timer);
  }, [frame.key]);
  const change: TweakChange[] = size === undefined ? [] : [{ part: "num", property: "font-size", from: `${size} px`, to: `${size + GROW_PX} px` }];
  return (
    <div ref={probe} data-qa2-proof-card="" className="flex flex-col gap-1.5 px-2 pb-2">
      <BeforeAfter frame={frame} view={view} afterCss={size === undefined ? undefined : `font-size:${size + GROW_PX}px !important`} />
      <p data-qa2-proof-line="" className="break-words font-ui-mono text-nano text-ui-2">
        {fx().proofLine({ ...proof, changes: change })}
      </p>
      <span className="flex gap-1.5">
        <button type="button" data-qa2-proof-action="confirm" className={ACTION} title="Mark the note fixed" onClick={onConfirm}>
          Confirm
        </button>
        <button type="button" data-qa2-proof-action="reject" className={ACTION} title="Keep the note open" onClick={onReject}>
          Reject
        </button>
      </span>
    </div>
  );
}
