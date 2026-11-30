// A widget package's Console section, on its Data tab (Phase 6): what its script (and its connector) wrote with `console`, why its guest stopped or its
// stylesheet was left out, and its budget — the guest's time per step against the sandbox's limit (protocol.ts LIMITS). For the
// author testing a folder, and for anyone wondering why a widget shows an error. Reads the shared host; draws nothing until the
// widget is on the canvas.
import { useEffect, useState, useSyncExternalStore } from "react";
import { Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { scriptedHost } from "@/widgets/scripted/host";
import { packages, widgetManifest } from "@/widgets/scripted/packages";
import { LIMITS, type LogLine } from "@/widgets/scripted/protocol";

/**
 * The budget line: the median and the slowest of the last steps, and how close they come to the budget (guest.ts `StepBudget`):
 * a median over it is what stops a widget, a slowest near the ceiling is a runaway's warning, half the budget is a hint.
 */
export function budgetOf(ms: readonly number[]): { median: number; max: number; tone: "ok" | "warn" | "crit"; text: string } | undefined {
  if (!ms.length) return undefined;
  const sorted = [...ms].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const max = sorted[sorted.length - 1];
  const tone = median > LIMITS.perPlacementMs || max >= LIMITS.ceilingMs * 0.8 ? "crit" : median >= LIMITS.perPlacementMs * 0.5 ? "warn" : "ok";
  const r = (n: number) => (n < 1 ? n.toFixed(2) : n.toFixed(1));
  return { median, max, tone, text: `${r(median)} ms a step (slowest ${r(max)} ms); the budget is ${LIMITS.perPlacementMs} ms` };
}

const TONE = { ok: "text-ui-ok", warn: "text-ui-warn", crit: "text-ui-danger" } as const;
const LEVEL: Record<LogLine["level"], string> = { log: "text-ui-2", warn: "text-ui-warn", error: "text-ui-danger" };

let changes = 0;

interface ConnectorLine {
  level: string;
  text: string;
  at: string;
}

/** The package's connector's lines (connector.rs, `GET /api/sources/<package>/log`), read every 2 s; none for a package without one. */
function useConnectorLog(pkg: string, has: boolean): ConnectorLine[] {
  const [lines, setLines] = useState<ConnectorLine[]>([]);
  useEffect(() => {
    if (!has) return;
    let live = true;
    const read = () =>
      void fetch(`/api/sources/${encodeURIComponent(pkg)}/log`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { lines: [] }))
        .then((v: { lines?: ConnectorLine[] }) => live && setLines(Array.isArray(v.lines) ? v.lines.slice(-LIMITS.logLines) : []))
        .catch(() => undefined);
    read();
    const timer = setInterval(read, 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [pkg, has]);
  return lines;
}

/** Whether the package has a connector (its manifest, from the server's package list). */
function useHasConnector(pkg: string): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    let live = true;
    void packages().then((list) => {
      const info = list.find((p) => p.id === pkg);
      if (live) setHas(!!(info && widgetManifest(info)?.connector));
    });
    return () => {
      live = false;
    };
  }, [pkg]);
  return has;
}

export default function ConsoleSection({ pkg }: { pkg: string }) {
  const connector = useHasConnector(pkg);
  const connectorLines = useConnectorLog(pkg, connector);
  // the host hands out a fresh object per read: subscribe to a count of changes, and read the lines when it moves
  useSyncExternalStore(
    (fn) => scriptedHost.subscribeLogs(pkg, () => {
      changes++;
      fn();
    }),
    () => changes,
    () => changes,
  );
  const logs = scriptedHost.logs(pkg);
  const [ms, setMs] = useState<number[]>([]);
  useEffect(() => {
    const read = () => setMs([...scriptedHost.timings(pkg)]);
    read();
    const timer = setInterval(read, 1000);
    return () => clearInterval(timer);
  }, [pkg]);
  const budget = budgetOf(ms.slice(-30));
  return (
    <section aria-label="Console" data-testid="console-section" className="space-y-2 border-b border-ui-subtle px-4 py-3">
      <div className="flex items-center gap-2">
        <h3 className="flex items-center gap-1.5 text-caption font-medium uppercase tracking-wide text-ui-3">
          <Terminal className="h-3.5 w-3.5" /> Console
        </h3>
        <span className="flex-1" />
        {logs.lines.length > 0 && (
          <Button small variant="ghost" onClick={() => scriptedHost.clearLogs(pkg)}>
            Clear
          </Button>
        )}
      </div>
      {budget && <p className={`text-caption ${TONE[budget.tone]}`}>{budget.text}</p>}
      {logs.fault && <p role="alert" className="text-caption text-ui-danger">Stopped: {logs.fault}</p>}
      {logs.cssIssues.map((i) => (
        <p key={i} className="text-caption text-ui-warn">
          Stylesheet left out: {i}
        </p>
      ))}
      {logs.lines.length ? (
        <ol className="max-h-48 space-y-0.5 overflow-y-auto rounded-ui-md bg-ui-chrome p-2 font-ui-mono text-micro">
          {logs.lines.map((l, i) => (
            <li key={`${l.at}-${i}`} className={LEVEL[l.level]}>
              <span className="text-ui-3">{new Date(l.at).toLocaleTimeString()} </span>
              {l.text}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-caption text-ui-3">Nothing written yet. The widget's console.log, warn and error lines show here (the last {LIMITS.logLines}).</p>
      )}
      {connector && (
        <>
          <h4 className="pt-1 text-caption font-medium text-ui-3">Connector</h4>
          {connectorLines.length ? (
            <ol data-testid="connector-log" className="max-h-48 space-y-0.5 overflow-y-auto rounded-ui-md bg-ui-chrome p-2 font-ui-mono text-micro">
              {connectorLines.map((l, i) => (
                <li key={`${l.at}-${i}`} className={LEVEL[(l.level === "warn" || l.level === "error" ? l.level : "log") as LogLine["level"]]}>
                  <span className="text-ui-3">{new Date(l.at).toLocaleTimeString()} </span>
                  {l.text}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-caption text-ui-3">Nothing from the connector yet. Its console lines and the errors that stopped it show here.</p>
          )}
        </>
      )}
    </section>
  );
}
