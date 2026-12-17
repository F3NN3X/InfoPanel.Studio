import { useEffect, useState } from "react";
import { Bug, Check, Copy, FolderOpen, Globe, History } from "lucide-react";
import { StudioLogo } from "@/components/studio/studio-logo";
import { BUILD_ID } from "@/lib/buildInfo";
import { cn } from "@/lib/utils";
import { errorText, ipc } from "../ipc";
import { shortDate } from "../model/changelog";
import { PageState } from "../page-state";
import { useFound, useStore } from "../store";
import type { AppInfo } from "../types";
import { Button } from "@/components/ui/button";
import { Group, HeroCard, useFlag } from "../ui";
import { HistoryGroup } from "./history-card";

const ISSUES_URL = "https://github.com/F3NN3X/InfoPanel.Studio/issues/new";
const WEBSITE_URL = "https://sidegrid.themely.dev";

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The System rows: Version, Studio build, Channel, WebView2 and Windows. */
export function systemRows(info: AppInfo): [string, string][] {
  const rows: [string, string | null][] = [
    ["Version", `${info.version} (built ${info.buildDate})`],
    ["Studio build", BUILD_ID],
    ["Channel", capitalize(info.channel)],
    ["WebView2", info.webview],
    ["Windows", info.os],
  ];
  return rows.filter((r): r is [string, string] => r[1] !== null);
}

/** The rows as `Key: Value` lines, for Copy system info and the issue template. */
export function systemText(info: AppInfo): string {
  return systemRows(info)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}

export function AboutSection() {
  const { go, toast } = useStore();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [copied, flash] = useFlag();
  const hero = useFound("about-hero");
  const files = useFound("about-files");

  useEffect(() => {
    let alive = true;
    setFailure(null);
    void ipc.appInfo().then((i) => alive && setInfo(i)).catch((e) => alive && setFailure(errorText(e)));
    return () => {
      alive = false;
    };
  }, [tries]);

  if (!info) return <PageState what="the app details" error={failure} onRetry={() => setTries((n) => n + 1)} />;
  const fail = (e: unknown) => toast(errorText(e), true);
  const copy = () => navigator.clipboard.writeText(systemText(info)).then(flash, () => toast("Could not copy.", true));
  const paths: [string, string][] = [
    ["Settings file", info.paths.settingsFile],
    ["Dashboards and themes", info.paths.dataDir],
    ["Logs", info.paths.logsDir],
  ];

  return (
    <>
      <HeroCard className="flex flex-wrap items-center gap-4.5 p-6">
        <div ref={hero.ref} className={cn("h-15 w-15 rounded-2xl", hero.className)}>
          <StudioLogo className="h-full w-full" />
        </div>
        <div className="flex min-w-35 flex-1 flex-col gap-1">
          <span className="text-display font-medium">
            Sidegrid <span className="font-normal text-s-muted">by Themely</span>
          </span>
          <span className="text-body text-s-muted">
            Version {info.version} · {capitalize(info.channel)} · built {shortDate(info.buildDate)}
          </span>
        </div>
        <Button onClick={() => void copy()}>
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copied ? "Copied" : "Copy system info"}
        </Button>
      </HeroCard>

      <Group title="System">
        <div className="divide-y divide-s-divider overflow-hidden rounded-xl border border-s-card-line bg-s-card">
          {systemRows(info).map(([k, v]) => (
            <div key={k} className="flex gap-4 px-4.5 py-2.75 text-body">
              <span className="w-35 shrink-0 text-s-muted">{k}</span>
              <span className="min-w-0 break-words font-mono text-caption text-s-strong">{v}</span>
            </div>
          ))}
        </div>
      </Group>

      <Group title="Files">
        <div ref={files.ref} className={cn("divide-y divide-s-divider overflow-hidden rounded-xl border border-s-card-line bg-s-card", files.className)}>
          {paths.map(([label, path]) => (
            <div key={label} className="flex flex-wrap items-center gap-3.5 px-4.5 py-3">
              <div className="flex min-w-35 flex-1 flex-col gap-0.75">
                <span className="text-body font-medium">{label}</span>
                <span className="break-all font-mono text-caption text-s-muted">{path}</span>
              </div>
              <Button className="h-7.5 text-caption" aria-label={`Show ${label}`} onClick={() => void ipc.revealPath(path).catch(fail)}>
                <FolderOpen className="h-3.75 w-3.75" />
                Show
              </Button>
            </div>
          ))}
        </div>
      </Group>

      <HistoryGroup />

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => go("changelog")}>
          <History className="h-4 w-4" />
          Changelog
        </Button>
        <Button onClick={() => void ipc.openExternal(`${ISSUES_URL}?body=${encodeURIComponent(systemText(info))}`).catch(fail)}>
          <Bug className="h-4 w-4" />
          Report an issue
        </Button>
        <Button onClick={() => void ipc.openExternal(WEBSITE_URL).catch(fail)}>
          <Globe className="h-4 w-4" />
          Website
        </Button>
      </div>
    </>
  );
}
