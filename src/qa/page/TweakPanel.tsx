import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Picked } from "./PickLayer";
import { stylesOf } from "./pick";
import { ACTION } from "./Notes";
import { tweakDiff } from "./tweak-note";
import { lookTokens, tokenColour } from "./pick";
import type { Tweaks } from "./tweaks";

const INPUT = "h-6 w-full rounded-ui-sm border border-ui-strong bg-ui-raised px-1.5 font-ui-mono text-micro text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ui-accent";

const Row = ({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) => (
  <>
    <label htmlFor={htmlFor} className="text-ui-2">
      {label}
    </label>
    <div className="flex min-w-0 items-center gap-1.5">{children}</div>
  </>
);

interface TweakPanelProps {
  picked: Picked;
  tweaks: Tweaks;
  /** Save the changes as a note with their diff and pictures; the page puts the elements back. */
  onSave: () => void;
  onDiscard: () => void;
}

/**
 * The Tweak panel (4.3) for the picked element: font size, font weight, padding (all sides, or per side), gap, colour (the Look's tokens
 * only) and hide. Nothing else: this is not a devtools. A change draws live on the picked frame; Save turns the changes into a note with
 * a diff, Discard puts everything back. The panel follows the picker in the tab order, so Tab from the picked element lands here.
 */
export function TweakPanel({ picked, tweaks, onSave, onDiscard }: TweakPanelProps) {
  const [perSide, setPerSide] = useState(false);
  const s = stylesOf(picked.el);
  const sides = s.padding.split(" ").map((v) => parseFloat(v));
  const [t, r, b, l] = sides.length === 4 ? sides : [sides[0], sides[0], sides[0], sides[0]];
  const num = (v: string) => (v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : undefined);
  const px = (n: number) => `${n}px`;
  const part = picked.el.getAttribute("data-part") ?? picked.el.tagName.toLowerCase();
  const hidden = picked.el.getAttribute("data-qa2-tweak") !== null && getComputedStyle(picked.el).display === "none";
  const diff = tweakDiff(tweaks.changes);
  const tokens = lookTokens(picked.el);
  const colour = tokens.find((t) => t.name === tweaks.applied(picked.el, "color"));
  const apply = tweaks.apply;
  return (
    <section aria-label="Tweak" data-qa2-tweak-panel="" className="flex shrink-0 flex-col gap-2 border-t border-ui-subtle p-3 text-micro">
      <h3 className="flex items-baseline justify-between text-caption font-semibold text-ui-1">
        Tweak <span className="font-ui-mono text-micro font-normal text-ui-2">{part}</span>
      </h3>
      <p className="text-ui-3">The result you want, drawn on this frame only. The agent builds it in the widget's own tokens; it is not CSS to paste.</p>
      <p data-qa2-tweak-diff="" aria-live="polite" className="min-h-4 break-words font-ui-mono text-nano text-ui-2">
        {diff || "No changes yet."}
      </p>
      <span className="flex justify-end gap-1.5 pb-1">
        <button type="button" data-qa2-tweak-discard="" className={ACTION} onClick={onDiscard}>
          Discard
        </button>
        <button type="button" data-qa2-tweak-save="" disabled={!tweaks.changes.length} className={ACTION} onClick={onSave}>
          Save as a note
        </button>
      </span>
      <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5">
        <Row label="Font size" htmlFor="qa2-tw-size">
          <input id="qa2-tw-size" data-qa2-tweak-input="font-size" type="number" min={1} step={1} className={INPUT} value={parseFloat(s.fontSize)} onChange={(e) => { const n = num(e.target.value); if (n !== undefined) apply(picked, "font-size", { "font-size": px(n) }, `${n} px`); }} />
          <span className="text-ui-3">px</span>
        </Row>
        <Row label="Weight" htmlFor="qa2-tw-weight">
          <select id="qa2-tw-weight" data-qa2-tweak-input="font-weight" className={cn(INPUT, "cursor-pointer")} value={s.fontWeight} onChange={(e) => apply(picked, "font-weight", { "font-weight": e.target.value }, e.target.value)}>
            {[...new Set([s.fontWeight, "400", "500", "600", "700"])].sort().map((w) => (
              <option key={w}>{w}</option>
            ))}
          </select>
        </Row>
        <Row label="Padding" htmlFor="qa2-tw-padding">
          <input id="qa2-tw-padding" data-qa2-tweak-input="padding" type="number" min={0} step={1} aria-label="Padding, all sides" disabled={perSide} className={INPUT} value={t === r && r === b && b === l ? t : ""} placeholder={perSide ? "per side" : ""} onChange={(e) => { const n = num(e.target.value); if (n !== undefined) apply(picked, "padding", { padding: px(n) }, `${n} px`); }} />
          <button type="button" aria-expanded={perSide} data-qa2-tweak-sides="" onClick={() => setPerSide((on) => !on)} className={cn(ACTION, "shrink-0")}>
            {perSide ? "All" : "Sides"}
          </button>
        </Row>
        {perSide && (
          <>
            <span aria-hidden />
            <div className="grid grid-cols-4 gap-1">
              {(["Top", "Right", "Bottom", "Left"] as const).map((name, i) => (
                <input key={name} type="number" min={0} step={1} aria-label={`Padding ${name.toLowerCase()}`} data-qa2-tweak-input={`padding-${name.toLowerCase()}`} className={cn(INPUT, "px-1")} value={[t, r, b, l][i]} onChange={(e) => {
                  const n = num(e.target.value);
                  if (n === undefined) return;
                  const next = [t, r, b, l].map((v, j) => (j === i ? n : v));
                  apply(picked, "padding", { padding: next.map(px).join(" ") }, `${next.join(" ")} px`);
                }} />
              ))}
            </div>
          </>
        )}
        <Row label="Gap" htmlFor="qa2-tw-gap">
          <input id="qa2-tw-gap" data-qa2-tweak-input="gap" type="number" min={0} step={1} className={INPUT} value={parseFloat(s.gap)} onChange={(e) => { const n = num(e.target.value); if (n !== undefined) apply(picked, "gap", { gap: px(n) }, `${n} px`); }} />
          <span className="text-ui-3">px</span>
        </Row>
        <Row label="Colour" htmlFor="qa2-tw-color">
          <select id="qa2-tw-color" data-qa2-tweak-input="color" className={cn(INPUT, "cursor-pointer")} value={colour?.id ?? ""} onChange={(e) => { const tk = tokens.find((x) => x.id === e.target.value); if (tk) apply(picked, "color", { color: tokenColour(tk.id) }, tk.name); else tweaks.reset(picked, "color", ["color"]); }}>
            <option value="">The Look's own</option>
            {tokens.map((tk) => (
              <option key={tk.id} value={tk.id}>
                {tk.name}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Hide">
          <label className="flex items-center gap-1.5 text-ui-2">
            <input type="checkbox" data-qa2-tweak-input="hidden" checked={hidden} onChange={(e) => apply(picked, "hidden", { display: e.target.checked ? "none" : "revert-layer" }, e.target.checked ? "hidden" : "shown")} className="h-3.5 w-3.5 accent-ui-accent" />
            Hide this element
          </label>
        </Row>
      </div>
    </section>
  );
}
