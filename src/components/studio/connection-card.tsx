import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { answeredBy, BACKENDS, identityLabel, PRESETS, type Preset } from "@/lib/data-source";
import { cn } from "@/lib/utils";
import { FIELD, InlineRow, SELECT, StackRow } from "./setting-rows";
import { useApiAddress } from "./use-api-address";
import type { ApiLink } from "./use-data-api-grace";

interface ConnectionCardProps {
  /** The saved base URL (undefined = default). */
  value?: string;
  onChange: (url: string) => void;
  /** The live state and the last ping (the status bar's, SPEC §3.4). */
  dataApi: { state: ApiLink; latencyMs?: number | null };
}

/** The status pill's wording: "Connected · 18 ms", "Slow · 640 ms", Reconnecting during the grace, or the error. */
export function connectionPill(dataApi: ConnectionCardProps["dataApi"]): { text: string; tone: "ok" | "warn" | "bad" } {
  const ms = typeof dataApi.latencyMs === "number" ? ` · ${dataApi.latencyMs} ms` : "";
  switch (dataApi.state) {
    case "connected":
      return { text: `Connected${ms}`, tone: "ok" };
    case "slow":
      return { text: `Slow${ms}`, tone: "warn" };
    case "reconnecting":
      return { text: "Reconnecting", tone: "warn" };
    default:
      return { text: "Can't reach the Data API", tone: "bad" };
  }
}

const PILL = {
  ok: { icon: CircleCheck, tone: "text-ui-ok" },
  warn: { icon: TriangleAlert, tone: "text-ui-warn" },
  bad: { icon: CircleAlert, tone: "text-ui-danger" },
} as const;

/**
 * Data's Connection card (SPEC §10.2): the status pill, the data source preset (InfoPanel, Rust Panel or custom), the
 * Data API's address and port, which app answered, Test connection and the API index. It was Behaviour › Connection
 * in the old profile inspector. The address is saved as `config.dataApiUrl`.
 */
export function ConnectionCard({ value, onChange, dataApi }: ConnectionCardProps) {
  const { draft, host, port, editHost, editPort, preset, choosePreset, probe, base, valid, commit, test, identity } = useApiAddress(value, onChange);
  const onEnter = (e: { key: string }) => e.key === "Enter" && commit();
  const pill = connectionPill(dataApi);
  const Icon = PILL[pill.tone].icon;

  return (
    <section data-nav-section="connection" aria-label="Connection" className="flex shrink-0 flex-col gap-2 border-b border-ui-subtle p-3.5 font-ui">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-body font-medium text-ui-1">Connection</span>
        <span className={cn("flex items-center gap-1.25 text-micro", PILL[pill.tone].tone)}>
          <Icon className="h-3.5 w-3.5" aria-hidden />
          {pill.text}
        </span>
      </div>
      <InlineRow label="Data source" hint="InfoPanel or Rust Panel: both serve the same Data API. Custom keeps the address you type.">
        <select
          value={preset}
          aria-label="Data source"
          data-nav-control="preset"
          onChange={(e) => choosePreset(e.target.value as Preset)}
          className={cn(SELECT, "min-w-0 shrink")}
        >
          {PRESETS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </InlineRow>
      <StackRow label="Data API address" hint="Where the dashboard reads sensor data from: the host (an IP address or name) and the port">
        <div className="flex gap-2">
          <input
            type="text"
            value={host}
            aria-label="Data API host"
            aria-invalid={!valid}
            aria-describedby={valid ? undefined : "data-api-url-error"}
            data-nav-control="url"
            placeholder="127.0.0.1"
            onChange={(e) => editHost(e.target.value)}
            onBlur={commit}
            onKeyDown={onEnter}
            spellCheck={false}
            className={cn(FIELD, "h-7.5 min-w-0 flex-1 font-ui-mono text-micro", !valid && "border-ui-danger")}
          />
          <input
            type="text"
            inputMode="numeric"
            value={port}
            aria-label="Data API port"
            aria-invalid={!valid}
            placeholder={String(BACKENDS.infopanel.port)}
            onChange={(e) => editPort(e.target.value)}
            onBlur={commit}
            onKeyDown={onEnter}
            spellCheck={false}
            className={cn(FIELD, "h-7.5 w-18 shrink-0 font-ui-mono text-micro", !valid && "border-ui-danger")}
          />
        </div>
      </StackRow>
      {valid ? (
        <div className="truncate font-ui-mono text-micro text-ui-4" title="The Data API URL Studio saves">
          {draft}
        </div>
      ) : (
        <div id="data-api-url-error" role="alert" className="text-micro text-ui-danger">
          Enter a host and a port from 1 to 65535.
        </div>
      )}
      <div className="flex min-h-7 items-center gap-2 text-caption text-ui-3">
        <span className="min-w-0 flex-1 truncate">Answered by</span>
        <span role="status" aria-label="Answered by" className={cn("truncate font-ui-mono", identity ? "text-ui-1" : "text-ui-4")}>
          {valid ? answeredBy(identity) : "–"}
        </span>
      </div>
      <div className="flex min-h-7 items-center gap-2 text-caption text-ui-3">
        <span className="min-w-0 flex-1 truncate">Test connection</span>
        <span role="status" className="flex items-center gap-2">
          {probe === "testing" && <span>testing…</span>}
          {probe === "ok" && <span className="text-ui-ok">connected{identity ? ` · ${identityLabel(identity)}` : ""}</span>}
          {probe === "fail" && <span className="text-ui-danger">not reachable</span>}
        </span>
        <button
          type="button"
          onClick={() => void test()}
          disabled={!valid}
          className="h-7 rounded-md border border-ui-strong px-2.5 text-ui-2 hover:bg-ui-hover hover:text-ui-1 disabled:pointer-events-none disabled:opacity-40"
        >
          Test
        </button>
      </div>
      <div className="flex min-h-7 items-center gap-2 text-caption text-ui-3">
        <span className="min-w-0 flex-1 truncate">API index</span>
        {valid ? (
          <a
            href={`${base}/`}
            target="_blank"
            rel="noreferrer"
            title="Every data point the Data API serves, grouped by source"
            className="rounded-sm text-ui-accent-text hover:underline"
          >
            Open ↗
          </a>
        ) : (
          <span className="text-ui-hint">Open ↗</span>
        )}
      </div>
    </section>
  );
}
