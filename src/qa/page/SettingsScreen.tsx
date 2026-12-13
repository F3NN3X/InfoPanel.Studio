import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Download, Eye, Keyboard, ScanSearch, Server, SlidersHorizontal, Bot, StickyNote, Upload, type LucideIcon } from "lucide-react";
import { Button, FOCUS_RING } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Segmented } from "@/components/ui/segmented";
import { Toggle } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";
import { CANVASES, DEFAULT_PANEL, FONTS_MS, MOTION_MS, OVERFLOW_TOLERANCE_PX, OVERLAP_MIN_AREA_PX2, parsePanel, parseSpans, SETTLE_MS, STACKED_BELOW_PX, STUB_CHARS, TEXT_CONTRAST, TEXT_SLIVER_PX, TINY_PX, TINY_UNIT_PX, WASTED_ALLOWED, WASTED_EXTENT, type LookKind } from "@/qa/engine";
import { qaLookIds } from "@/qa/look/theme";
import { CANVAS_NAME, PanelOptions } from "./ContextBar";
import { SHORTCUTS } from "./keys";
import { KEPT } from "./Notes";
import { changesIn, LOOK_READS, parseSettings, serializeSettings, settingsStore, type QaSettings } from "./settings-store";
import type { QaPage } from "./use-qa-page";
import { parseSection, writeScreenParams } from "./url-state";

const LABEL = "text-micro font-medium uppercase tracking-wider text-ui-3";
const SELECT = "h-8 max-w-80 cursor-pointer rounded-ui-md border border-ui-strong bg-ui-raised px-2.5 text-caption text-ui-1 hover:border-ui-hover-edge focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent";
const VALUE = "inline-flex items-baseline gap-1 rounded-ui-md border border-ui-subtle bg-ui-app px-2 py-0.5 font-ui-mono text-caption tabular-nums text-ui-1";

const SECTIONS: readonly { id: string; name: string; icon: LucideIcon }[] = [
  { id: "defaults", name: "Defaults", icon: SlidersHorizontal },
  { id: "checks", name: "Checks", icon: ScanSearch },
  { id: "reads", name: "Reads", icon: Eye },
  { id: "notes", name: "Notes", icon: StickyNote },
  { id: "agent", name: "Agent", icon: Bot },
  { id: "server", name: "Server", icon: Server },
  { id: "shortcuts", name: "Shortcuts", icon: Keyboard },
];

/** One row: what it is on the left, its control on the right. */
function Row({ name, about, children, attr }: { name: string; about?: ReactNode; children: ReactNode; attr?: Record<string, string> }) {
  return (
    <div {...attr} className="grid grid-cols-[280px_minmax(0,1fr)] items-center gap-6 border-b border-ui-subtle py-3 last:border-b-0">
      <div className="min-w-0">
        <div className="text-caption text-ui-1">{name}</div>
        {about && <div className="mt-0.5 text-micro leading-normal text-ui-3">{about}</div>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

function Section({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section data-qa2-settings-section={id} aria-label={title} className="scroll-mt-2">
      <p className="mb-1 flex items-baseline gap-3 border-b border-ui-subtle pb-2">
        <span className={LABEL}>{title}</span>
        {aside && <span className="text-micro text-ui-3">{aside}</span>}
      </p>
      <div>{children}</div>
    </section>
  );
}

const secs = (ms: number) => `${ms / 1000}`;

/** The check thresholds, read from the engine: the page, `tools/qa/report.mjs` and the baselines all run it, so these are theirs too. */
const CHECKS: readonly { id: string; name: string; about: string; value: ReactNode }[] = [
  { id: "settle", name: "Settle wait", about: "A frame is read this long after it was drawn.", value: <>{secs(SETTLE_MS)}<small className="text-ui-3">s</small></> },
  { id: "fonts", name: "Font wait", about: "The longest wait for font faces before it is read anyway.", value: <>{secs(FONTS_MS)}<small className="text-ui-3">s</small></> },
  { id: "motion", name: "Motion wait", about: "The longest wait for a pack's motion to go quiet.", value: <>{secs(MOTION_MS)}<small className="text-ui-3">s</small></> },
  { id: "overflow", name: "Overflow tolerance", about: "How far an element may cross its zone. Bleed uses it too.", value: <>{OVERFLOW_TOLERANCE_PX}<small className="text-ui-3">px</small></> },
  { id: "overlap", name: "Overlap floor", about: `Text boxes meeting by less than this are not an overlap, nor are slivers under ${TEXT_SLIVER_PX} px.`, value: <>{OVERLAP_MIN_AREA_PX2}<small className="text-ui-3">px²</small></> },
  { id: "contrast", name: "Contrast", about: "Text that does not read on its ground. Needs a Look.", value: <>{TEXT_CONTRAST.body}<small className="text-ui-3">: 1</small><span className="px-1 font-ui text-micro text-ui-3">large text</span>{TEXT_CONTRAST.large}<small className="text-ui-3">: 1</small></> },
  { id: "tiny", name: "Tiny text", about: "Text under this, and units (the % beside a number) under the second.", value: <>{TINY_PX}<small className="text-ui-3">px</small><span className="px-1 font-ui text-micro text-ui-3">units</span>{TINY_UNIT_PX}<small className="text-ui-3">px</small></> },
  { id: "wasted", name: "Wasted space", about: "Content takes less than this share of a large card.", value: <>{Math.round(WASTED_EXTENT * 100)}<small className="text-ui-3">%</small></> },
  { id: "stacked", name: "Stacked text", about: "Two or more text lines in a card shorter than this.", value: <>{STACKED_BELOW_PX}<small className="text-ui-3">px</small></> },
  { id: "cut", name: "Cut text", about: "Text cut to fewer characters than this, then an ellipsis.", value: <>{STUB_CHARS}<small className="text-ui-3">chars</small></> },
];

const READS: Readonly<Record<LookKind, { name: string; about: string }>> = {
  truncated: { name: "Cut text", about: `Text cut to under ${STUB_CHARS} characters.` },
  tiny: { name: "Tiny text", about: `Under ${TINY_PX} px, units under ${TINY_UNIT_PX} px.` },
  wasted: { name: "Wasted space", about: `Content covers under ${Math.round(WASTED_EXTENT * 100)} % of a large card. ${Object.keys(WASTED_ALLOWED).join(" and ")} are exempt.` },
  stacked: { name: "Stacked text", about: `Two or more text lines in a card under ${STACKED_BELOW_PX} px tall.` },
};

const SPANS_MODE = (spans: string) => (spans === "" ? "auto" : spans === "classic" ? "classic" : "custom");

/** The Settings screen (`view=settings`): section nav on the left, a form on the right, a bar with Save under it. */
export function SettingsScreen(q: QaPage) {
  const { screens, notesKind, exportNotes, importNotes, setPageView } = q;
  const saved = useSyncExternalStore(settingsStore.subscribe, settingsStore.get);
  const [draft, setDraft] = useState<QaSettings>(saved);
  // the section open is in the address (`section=`)
  const [section, setSection] = useState(() => parseSection(window.location.search));
  useEffect(() => writeScreenParams({ section: section === SECTIONS[0].id ? "" : section }), [section]);
  const scroller = useRef<HTMLDivElement>(null);
  const importer = useRef<HTMLInputElement>(null);
  const changes = changesIn(draft, saved);
  const edit = (patch: Partial<QaSettings>) => setDraft((d) => ({ ...d, ...patch }));
  const save = () => {
    // what is kept is what a reload reads back: an unreadable panel or spans are none
    const kept = parseSettings(serializeSettings(draft));
    settingsStore.save(kept);
    setDraft(kept);
  };
  const discard = () => setDraft(saved);
  const live = useRef({ changes, save });
  live.current = { changes, save };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && live.current.changes) {
        e.preventDefault();
        live.current.save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // a link to a section opens at it
  useEffect(() => void (section !== SECTIONS[0].id && scroller.current?.querySelector(`[data-qa2-settings-section="${section}"]`)?.scrollIntoView({ block: "start" })), []);
  const go = (id: string) => {
    setSection(id);
    scroller.current?.querySelector(`[data-qa2-settings-section="${id}"]`)?.scrollIntoView({ block: "start" });
  };
  const mode = SPANS_MODE(draft.spans);
  const spansBad = mode === "custom" && !parseSpans(draft.spans).length;
  const notesPath = notesKind === "app" ? "qa-notes.json, in the app's data folder" : notesKind === "dev" ? "src/qa/data/notes.json" : "Not kept here: these notes are read-only";

  return (
    <div data-qa2-view="settings" data-qa2-changes={changes} className="flex min-h-0 min-w-0 flex-1 gap-2">
      <nav aria-label="Settings sections" className="flex w-50 shrink-0 flex-col gap-0.5 rounded-xl border border-ui-subtle bg-ui-panel p-2">
        <p className={cn(LABEL, "px-2.5 pb-1.5 pt-1")}>Widget QA</p>
        {SECTIONS.map(({ id, name, icon: Icon }) => (
          <button key={id} type="button" data-qa2-settings-nav={id} aria-current={section === id ? "true" : undefined} onClick={() => go(id)} className={cn("flex h-8 items-center gap-2.5 rounded-ui-md border px-2.5 text-left text-caption", FOCUS_RING, section === id ? "border-ui-edge bg-ui-raised font-medium text-ui-1" : "border-transparent text-ui-2 hover:bg-ui-hover hover:text-ui-1")}>
            <Icon aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
            {name}
          </button>
        ))}
      </nav>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-ui-subtle bg-ui-panel">
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-8 py-5">
          <div className="flex max-w-225 flex-col gap-8">
            <Section id="defaults" title="Defaults" aside="Used when the address does not set them">
              <Row name="Panel" about="The size and grid frames are built at.">
                <select aria-label="Default Panel" data-qa2-default="panel" className={SELECT} value={draft.panel} onChange={(e) => edit({ panel: e.target.value })}>
                  <option value="">Your active screen</option>
                  <PanelOptions panel={parsePanel(draft.panel) ?? DEFAULT_PANEL} screens={screens} />
                </select>
              </Row>
              <Row name="Spans" about="The frames the Sizes canvas draws.">
                <Segmented label="Default spans" options={[{ value: "auto", label: "Panel's own" }, { value: "classic", label: "Classic sizes" }, { value: "custom", label: "These spans" }]} value={mode} onChange={(m) => edit({ spans: m === "auto" ? "" : m === "classic" ? "classic" : "1x1,2x1,2x2" })} />
                {mode === "custom" && (
                  <input aria-label="Default spans, such as 2x1,3x1" data-qa2-default="spans" aria-invalid={spansBad || undefined} value={draft.spans} onChange={(e) => edit({ spans: e.target.value })} placeholder="1x1,2x1,2x2" className={cn("h-8 w-44 rounded-ui-md border bg-ui-raised px-2.5 font-ui-mono text-caption text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent", spansBad ? "border-ui-danger" : "border-ui-strong")} />
                )}
              </Row>
              <Row name="Look">
                <select aria-label="Default Look" data-qa2-default="look" className={SELECT} value={draft.look} onChange={(e) => edit({ look: e.target.value, variant: "" })}>
                  <option value="">None</option>
                  {qaLookIds().map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                  {draft.look && !qaLookIds().includes(draft.look) && <option value={draft.look}>{draft.look}</option>}
                </select>
              </Row>
              <Row name="Open on" about="Unless the address names a widget or a canvas.">
                <Segmented label="Open on" options={CANVASES.map((c) => ({ value: c, label: CANVAS_NAME[c] }))} value={draft.canvas} onChange={(canvas) => edit({ canvas })} />
              </Row>
              <Row name="Data" about="No default: the page always starts on Fixtures, so a run is never read against live data by chance.">
                <span className="text-caption text-ui-3">Always Fixtures. Change it in the top bar.</span>
              </Row>
            </Section>

            <Section id="checks" title="Checks" aside="Read-only">
              <p data-qa2-checks-note="" className="pb-1 pt-3 text-caption text-ui-2">The same values as report.mjs and the baselines.</p>
              {CHECKS.map((c) => (
                <Row key={c.id} name={c.name} about={c.about} attr={{ "data-qa2-threshold": c.id }}>
                  <span className={VALUE}>{c.value}</span>
                </Row>
              ))}
            </Section>

            <Section id="reads" title="Reads" aside="Shown in the Looks chip of Findings. Runs always keep them.">
              {LOOK_READS.map((k) => (
                <Row key={k} name={READS[k].name} about={READS[k].about} attr={{ "data-qa2-read": k }}>
                  <Toggle label={`Show ${READS[k].name.toLowerCase()} reads`} checked={draft.reads[k]} onChange={(on) => edit({ reads: { ...draft.reads, [k]: on } })} />
                  <span className="text-caption text-ui-2">{draft.reads[k] ? "Shown" : "Hidden"}</span>
                </Row>
              ))}
            </Section>

            <Section id="notes" title="Notes">
              <Row name="Stored in" about={KEPT[notesKind]}>
                <span data-qa2-notes-path="" className={cn(VALUE, "break-all")}>{notesPath}</span>
              </Row>
              <Row name="Move notes" about="Import merges: a note the file has replaces the one here.">
                <Button small icon={<Download strokeWidth={1.5} />} data-qa2-settings-export="" disabled={notesKind === "loading"} onClick={exportNotes}>
                  Export notes
                </Button>
                {notesKind === "app" && (
                  <>
                    <Button small icon={<Upload strokeWidth={1.5} />} data-qa2-settings-import="" onClick={() => importer.current?.click()}>
                      Import notes…
                    </Button>
                    <input
                      ref={importer}
                      type="file"
                      accept="application/json,.json"
                      hidden
                      data-qa2-settings-import-file=""
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void importNotes(file);
                      }}
                    />
                  </>
                )}
              </Row>
            </Section>

            <Section id="agent" title="Agent">
              <Row name="Agent activity" about="The agent's connection and last calls, under the top bar. The reload line and the proposals always show.">
                <Toggle label="Show the agent's activity" checked={draft.strip} onChange={(strip) => edit({ strip })} />
                <span className="text-caption text-ui-2">{draft.strip ? "Shown" : "Hidden"}</span>
              </Row>
              <Row name="Connection" about="The endpoint, the tools and what was sent.">
                <Button small icon={<Bot strokeWidth={1.5} />} data-qa2-settings-agent="" onClick={() => setPageView("agent")}>
                  Open the Agent screen
                </Button>
              </Row>
            </Section>

            <Section id="server" title="Server">
              <Row name="Debug mode" about="Widget QA needs the app's server in debug mode.">
                <span className="inline-flex items-center gap-1.5 text-caption text-ui-1">
                  <i aria-hidden className="h-1.5 w-1.5 rounded-full bg-ui-ok" />
                  On · required for Widget QA
                </span>
                <span className="text-micro text-ui-3">Change in Studio settings › Diagnostics</span>
              </Row>
              <Row name="Address">
                <span data-qa2-server-address="" className={VALUE}>{window.location.host}</span>
                <span className="text-micro text-ui-3">Loopback only</span>
              </Row>
            </Section>

            <Section id="shortcuts" title="Shortcuts" aside="Off while typing">
              {SHORTCUTS.map((s) => (
                <div key={s.what} data-qa2-shortcut={s.what} className="flex items-center gap-3 border-b border-ui-subtle py-2 text-caption text-ui-2 last:border-b-0">
                  <span className="flex-1">{s.what}</span>
                  <span className="flex items-center gap-1">
                    {s.keys.map((k) => (
                      <Kbd key={k}>{k}</Kbd>
                    ))}
                  </span>
                </div>
              ))}
            </Section>
          </div>
        </div>
        <div data-qa2-settings-bar="" className="flex h-12 shrink-0 items-center gap-3 border-t border-ui-subtle px-8">
          <span data-qa2-unsaved={changes} className="flex items-center gap-2 text-caption text-ui-2">
            <i aria-hidden className={cn("h-2 w-2 rounded-full", changes ? "bg-ui-unsaved" : "border border-ui-control")} />
            {changes ? `${changes} unsaved ${changes === 1 ? "change" : "changes"}` : "No unsaved changes"} · Settings apply to this browser.
          </span>
          <span className="flex-1" />
          <Button small variant="ghost" data-qa2-settings-discard="" disabled={!changes} onClick={discard}>
            Discard
          </Button>
          <Button small variant="primary" data-qa2-settings-save="" disabled={!changes} onClick={save}>
            Save
          </Button>
        </div>
      </main>
    </div>
  );
}
