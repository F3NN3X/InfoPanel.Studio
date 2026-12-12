import { useEffect, useRef, type ReactNode } from "react";
import { Crosshair } from "lucide-react";
import { WIDGET_FILES } from "@/qa/data/files.generated";
import { withDemo } from "@/qa/data/demo-settings";
import type { Frame } from "@/qa/engine";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { FIXTURE_TOKENS } from "./design/fixtures";
import { partName, rectIn, stylesOf, tokenOf } from "./pick";
import type { Picked } from "./PickLayer";

/** The settings a frame draws with: a zone's own placement's, else the demo settings fixture data needs (`demo-settings.ts`). */
const settingsOf = (frame: Frame, live: boolean) => (frame.placement ? withDemo(frame.widget, frame.placement.settings ?? {}, live) : withDemo(frame.widget, {}, live));

const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <>
    <dt className="text-ui-3">{name}</dt>
    <dd className="min-w-0 break-all font-ui-mono text-ui-1">{children}</dd>
  </>
);

/** What the inspector does with the picker: its mode, what is picked, and the Tweak panel under it. */
export interface PickControls {
  active: boolean;
  onToggle: () => void;
  picked: Picked | null;
  /** The Tweak panel for the picked element (drawn under its panel, so the tab order runs Pick, picked element, Tweak). */
  tweak?: ReactNode;
}

/** The picked element: its part name, its box in the frame, its computed styles (the colour with the Look token it resolves to) and its source. */
function PickedElement({ picked, widget }: { picked: Picked; widget: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { name, named } = partName(picked.el, picked.box);
  const [x, y, w, h] = rectIn(picked.el, picked.box);
  const st = stylesOf(picked.el);
  const token = tokenOf(st.color, picked.box, FIXTURE_TOKENS.map((t) => t.id));
  const files = WIDGET_FILES[widget];
  // a pick lands focus on its panel, so Tab from there runs on to the Tweak panel
  useEffect(() => heading.current?.focus({ preventScroll: true }), [picked.el]);
  return (
    <section aria-label="Picked element" data-qa2-picked={name} className="flex flex-col gap-1.5">
      <h3 ref={heading} tabIndex={-1} data-qa2-picked-heading="" className="break-all font-ui-mono text-micro font-medium text-ui-1 focus-visible:outline-2 focus-visible:outline-ui-accent">
        {name}
      </h3>
      {!named && <p className="text-nano text-ui-warn-text">No part name: this is the nearest named ancestor and its tag.</p>}
      <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 gap-y-0.5">
        <Row name="Box">{`${w}×${h} at ${x}, ${y}`}</Row>
        <Row name="Font">{`${st.fontFamily} ${st.fontSize} / ${st.lineHeight}`}</Row>
        <Row name="Weight">{st.fontWeight}</Row>
        <Row name="Colour">{token ? `${st.color} · ${token}` : st.color}</Row>
        <Row name="Padding">{st.padding}</Row>
        <Row name="Gap">{st.gap}</Row>
        <Row name="Source">{files ? `src/widgets/${files.folder}/${files.files[0]}` : "none"}</Row>
      </dl>
      <p className="text-nano text-ui-3">Source line: the dev-only transform (V3) adds it; fixture here.</p>
    </section>
  );
}

/** The selected frame: its key, size, the settings in effect and the widget's files; the Pick button and, once an element is picked, its panel and the Tweak panel. */
export function Inspector({ frame, live, pick }: { frame: Frame; live: boolean; pick?: PickControls }) {
  const settings = Object.entries(settingsOf(frame, live));
  const files = WIDGET_FILES[frame.widget];
  return (
    <section aria-label="Selected frame" data-qa2-inspector={frame.key} className={`flex ${pick?.picked ? "max-h-[70%]" : pick ? "max-h-[34%]" : "max-h-[45%]"} shrink-0 flex-col gap-2 overflow-y-auto border-t border-ui-subtle p-3 text-micro`}>
      <h2 className="flex items-center justify-between text-caption font-semibold text-ui-1">
        Frame
        {pick && (
          <Button small data-qa2-pick="" aria-pressed={pick.active} title="Pick an element in a frame (p); Esc leaves" icon={<Crosshair />} className={pick.active ? "border-ui-accent bg-ui-active" : ""} onClick={pick.onToggle}>
            {pick.active ? "Picking…" : "Pick"} <Kbd>p</Kbd>
          </Button>
        )}
      </h2>
      {pick?.active && <p className="text-ui-3" data-qa2-pick-help="">Move over a frame, or use the arrow keys: ↑ parent, ↓ child, ← → sibling. Enter or a click picks; Esc leaves.</p>}
      {pick?.picked && <PickedElement picked={pick.picked} widget={frame.widget} />}
      {pick?.picked && pick.tweak}
      <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 gap-y-1">
        <Row name="Key">{frame.key}</Row>
        <Row name="Span">{`${frame.span.cols}x${frame.span.rows}`}</Row>
        <Row name="Size">{`${Math.round(frame.px.w * 10) / 10}×${Math.round(frame.px.h * 10) / 10} px`}</Row>
        <Row name="Cell">{`${Math.round(frame.cell.w * 10) / 10}×${Math.round(frame.cell.h * 10) / 10} px`}</Row>
        {frame.layout && <Row name="Layout">{frame.layout}</Row>}
      </dl>
      <h3 className="pt-1 font-medium text-ui-2">Settings in effect</h3>
      {settings.length ? (
        <dl className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-x-2 gap-y-0.5">
          {settings.map(([k, v]) => (
            <Row key={k} name={k}>
              {typeof v === "string" ? v : JSON.stringify(v)}
            </Row>
          ))}
        </dl>
      ) : (
        <p className="text-ui-3">The widget's defaults.</p>
      )}
      {files && (
        <>
          <h3 className="pt-1 font-medium text-ui-2">Files</h3>
          <ul className="font-ui-mono text-ui-2">
            {files.files.map((f) => (
              <li key={f}>{`src/widgets/${files.folder}/${f}`}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
