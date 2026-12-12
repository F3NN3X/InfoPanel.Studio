import type { ReactNode } from "react";
import { WIDGET_FILES } from "@/qa/data/files.generated";
import { withDemo } from "@/qa/data/demo-settings";
import type { Frame } from "@/qa/engine";

/** The settings a frame draws with: a zone's own placement's, else the demo settings fixture data needs (`demo-settings.ts`). */
const settingsOf = (frame: Frame, live: boolean) => (frame.placement ? withDemo(frame.widget, frame.placement.settings ?? {}, live) : withDemo(frame.widget, {}, live));

const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <>
    <dt className="text-ui-3">{name}</dt>
    <dd className="min-w-0 break-all font-ui-mono text-ui-1">{children}</dd>
  </>
);

/** The selected frame: its key, size, the settings in effect and the widget's files. */
export function Inspector({ frame, live }: { frame: Frame; live: boolean }) {
  const settings = Object.entries(settingsOf(frame, live));
  const files = WIDGET_FILES[frame.widget];
  return (
    <section aria-label="Selected frame" data-qa2-inspector={frame.key} className="flex max-h-[45%] shrink-0 flex-col gap-2 overflow-y-auto border-t border-ui-subtle p-3 text-micro">
      <h2 className="text-caption font-semibold text-ui-1">Frame</h2>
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
