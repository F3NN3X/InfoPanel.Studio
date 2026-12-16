// Installed: every package in the package store, whatever brought it (Themely, a file, a folder under test), with where it came from
// and how far it is trusted, what it may do, and Remove. Install from file… asks the server to check the ZIP first and shows the
// install sheet: what it is, who signed it and what it may do (with what an update adds), then installs it only on Install.
import { useEffect, useRef, useState } from "react";
import { FileUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useQaServed } from "@/components/studio/qa-served";
import { AlertDialogParts } from "@/components/ui/dialog";
import { StatusChip } from "@/components/ui/status-chip";
import { openQa } from "@/lib/desktop";
import { packages, refreshPackages, subscribePackages, widgetManifest, type PackageInfo } from "@/widgets/scripted/packages";
import { GrantList } from "./grant-list";
import { checkFile, installFile, MarketplaceError, removePackage, type FileCheck } from "./marketplace-api";
import { grantText, originOf, type ListedPackage } from "./marketplace-model";
import { KeptCopiesGo, removalText, RemoveSheet } from "./remove-sheet";
import { WaitingPackages } from "./waiting-packages";

interface InstalledPanelProps {
  onAdd: (id: string, title: string, size: [number, number]) => void;
  toast: (message: string) => void;
}

/** A file picked and checked, waiting for the install sheet's answer. */
interface Sheet {
  name: string;
  bytes: Uint8Array;
  check: FileCheck;
}

export function InstalledPanel({ onAdd, toast }: InstalledPanelProps) {
  const [list, setList] = useState<ListedPackage[]>([]);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [problems, setProblems] = useState<{ name: string; lines: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState<string[]>([]);
  const [removing, setRemoving] = useState<PackageInfo | null>(null);
  const qaServed = useQaServed();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    const read = () => void packages().then((l) => live && setList(l));
    void refreshPackages().then(read);
    const off = subscribePackages(read);
    return () => {
      live = false;
      off();
    };
  }, []);

  const pick = async (file: File) => {
    setProblems(null);
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      setSheet({ name: file.name, bytes, check: await checkFile(bytes) });
    } catch (e) {
      setProblems({ name: file.name, lines: e instanceof MarketplaceError ? e.problems : [String(e)] });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  const install = async () => {
    if (!sheet) return;
    const s = sheet;
    setSheet(null);
    setBusy(true);
    try {
      const done = await installFile(s.bytes);
      toast(`Installed ${done.title ?? done.id}${done.kind === "theme" ? ": it's on the Theme page under Yours" : ""}`);
    } catch (e) {
      setProblems({ name: s.name, lines: e instanceof MarketplaceError ? e.problems : [String(e)] });
    } finally {
      setBusy(false);
    }
  };
  const remove = async (p: PackageInfo) => {
    setRemoving(null);
    try {
      await removePackage(p);
      toast(p.origin === "unpacked" ? `Stopped testing ${p.title ?? p.id}; the folder is untouched` : `Removed ${p.title ?? p.id}`);
    } catch (e) {
      toast(`Not removed: ${e instanceof Error ? e.message : String(e)}`);
    }
    // the list now: a copy with the same files in another place says nothing to `subscribePackages`
    setList(await packages());
  };

  const c = sheet?.check;
  const added = c?.installed ? (c.grants ?? []).filter((g) => !c.installed!.grants.includes(g)) : (c?.grants ?? []);
  const sheetOrigin = c ? originOf(c) : undefined;

  return (
    <div className="mx-auto flex w-full max-w-200 flex-col gap-4 px-6 py-6 max-sm:px-4" data-testid="installed-panel">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lead font-medium text-ui-1">Installed packages</h2>
        <span className="text-caption text-ui-3">{list.length ? `${list.length} in all` : "none yet"}</span>
        <span className="flex-1" />
        <input ref={input} type="file" accept=".zip,application/zip" className="hidden" aria-label="Package file" onChange={(e) => e.target.files?.[0] && void pick(e.target.files[0])} />
        <Button icon={<FileUp />} disabled={busy} onClick={() => input.current?.click()}>
          Install from file…
        </Button>
      </div>
      <p className="text-caption text-ui-3">
        Packages from Themely, from a file, and folders you are testing. A widget is in the Add panel and a theme on the Theme page under Yours. A package changed since it
        was signed, or pulled by Themely, is turned off.
      </p>
      {problems && (
        <div role="alert" className="rounded-ui-md border border-ui-danger/40 bg-ui-danger/8 px-3 py-2 text-caption text-ui-2">
          <p className="font-medium text-ui-danger">{problems.name} wasn't installed:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {problems.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}
      <WaitingPackages list={list} onWaiting={setWaiting} toast={toast} onChanged={async () => setList(await packages())} />
      <ul className="space-y-2">
        {list.map((p) => {
          const o = originOf(p);
          const m = widgetManifest(p);
          // a folder under test is only forgotten
          const asks = p.unreadable && p.origin !== "unpacked";
          const runs = !p.problems?.length && p.trust?.state !== "modified" && p.trust?.state !== "revoked";
          return (
            <li key={p.id} className="space-y-1.5 rounded-ui-lg border border-ui-subtle bg-ui-panel px-4 py-3" data-testid="installed-package">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-body font-medium text-ui-1">{p.title ?? p.id}</span>
                {p.version && <span className="font-ui-mono text-caption text-ui-3">{p.version}</span>}
                <span className="text-caption text-ui-3">{p.kind === "theme" ? "Theme" : "Widget"}</span>
                <StatusChip tone={o.tone}>{o.label}</StatusChip>
                <span className="flex-1" />
                {m && runs && (
                  <Button small icon={<Plus />} onClick={() => onAdd(p.id, m.title, m.size.default)}>
                    Add to screen
                  </Button>
                )}
                {qaServed && runs && (p.kind === "theme" || m) && (
                  <Button small onClick={() => openQa(p.kind === "theme" ? { look: p.id } : { w: p.id })}>
                    Check in Widget QA
                  </Button>
                )}
                {(p.origin === "unpacked" || !waiting.includes(p.id)) && (
                  <Button small variant="ghost" icon={<Trash2 />} onClick={() => (asks ? setRemoving(p) : void remove(p))}>
                    {p.origin === "unpacked" ? "Stop testing" : asks ? "Remove…" : "Remove"}
                  </Button>
                )}
              </div>
              <p className="font-ui-mono text-caption text-ui-3">{p.id}</p>
              {p.trust?.reason && !runs && <p className="text-caption text-ui-danger">{p.trust.reason}</p>}
              {p.problems?.map((x) => (
                <p key={x} className="text-caption text-ui-danger">
                  {x}
                </p>
              ))}
              {!!p.grants?.length && <p className="text-caption text-ui-2">It can: {p.grants.map(grantText).join(" · ")}</p>}
            </li>
          );
        })}
      </ul>

      <RemoveSheet name={removing?.id} what={removalText(true)} onCancel={() => setRemoving(null)} onRemove={() => removing && void remove(removing)} />

      <AlertDialogParts.Root open={!!sheet} onOpenChange={(open) => !open && setSheet(null)}>
        {sheet && c && (
          <AlertDialogParts.Content>
            <AlertDialogParts.Title>
              {c.installed ? `Replace ${c.title ?? c.id} ${c.installed.version} with ${c.version}?` : `Install ${c.title ?? c.id} ${c.version ?? ""}?`}
            </AlertDialogParts.Title>
            <AlertDialogParts.Description>
              {c.kind === "theme" ? "A theme" : "A widget"} from {sheet.name}: <span className="font-ui-mono">{c.id}</span>
            </AlertDialogParts.Description>
            {sheetOrigin && (
              <p className="flex items-center gap-2 text-caption text-ui-2">
                <StatusChip tone={sheetOrigin.tone}>{sheetOrigin.label}</StatusChip>
                {c.trust?.state === "unverified" && "Nobody signed it: install it only if you trust where it came from."}
              </p>
            )}
            {c.installed?.origin === "unpacked" && <p className="text-caption text-ui-warn">A folder with this id is under test: stop testing it first, or this install is refused.</p>}
            <p className="text-caption font-medium text-ui-3">{c.installed ? (added.length ? "New in this version, it can:" : "It asks for nothing new.") : (c.grants?.length ? "It can:" : "It asks for nothing beyond drawing on the screen.")}</p>
            <GrantList grants={added} />
            {waiting.includes(c.id) && <KeptCopiesGo />}
            <div className="flex justify-end gap-2">
              <Button small variant="ghost" onClick={() => setSheet(null)}>
                Cancel
              </Button>
              <Button small variant="primary" onClick={() => void install()}>
                {c.installed ? "Replace" : "Install"}
              </Button>
            </div>
          </AlertDialogParts.Content>
        )}
      </AlertDialogParts.Root>
    </div>
  );
}
