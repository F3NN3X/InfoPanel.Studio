// Test a local package: a package folder on this computer, loaded in place (`POST /api/packages/unpacked`, packages.rs). The server
// runs the same check Themely runs (ips-package) on every read, so a widget on screen picks up each saved edit within a couple of
// seconds (`watchUnpacked`), and a folder that stops passing shows its problems here. Nothing is copied or installed.
import { useEffect, useState } from "react";
import { Download, FolderOpen, Plus, RefreshCw, X } from "lucide-react";
import { downloadExample, EXAMPLES, packFolder, saveZip, THEMELY_AUTHOR_PACKAGES } from "./examples";
import { AlertDialogParts } from "@/components/ui/dialog";
import { ExternalLink, Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { StatusChip } from "@/components/ui/status-chip";
import { isTauri, pickPackageFolder } from "@/lib/desktop";
import { packages, refreshPackages, subscribePackages, widgetManifest, type PackageInfo } from "@/widgets/scripted/packages";
import { loadUnpacked, MarketplaceError, removePackage } from "./marketplace-api";
import { grantText, isWideGrant, localTrust } from "./marketplace-model";

const COMMANDS = [
  ["Check it as Themely will", "ips-package check <folder> --json"],
  ["Sign it with your publisher key", "node tools/packages/sign.mjs <folder> --key <you>.key"],
  ["Pack it for submitting", "ips-package pack <folder> --out <name>-<version>.zip"],
] as const;

interface DeveloperPanelProps {
  /** Places a widget package on the current screen (the Widgets page's add path). */
  onAdd: (id: string, title: string, size: [number, number]) => void;
  toast: (message: string) => void;
}

export function DeveloperPanel({ onAdd, toast }: DeveloperPanelProps) {
  const [list, setList] = useState<PackageInfo[]>([]);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  /** The folder whose Package for Themely… sheet is open, and what packing it gave. */
  const [submitting, setSubmitting] = useState<PackageInfo | null>(null);
  const [packed, setPacked] = useState<{ name: string; sha256: string } | { error: string } | null>(null);
  const pack = async (p: PackageInfo) => {
    try {
      const done = await packFolder(p.id);
      await saveZip(done.name, done.zip);
      setPacked({ name: done.name, sha256: done.sha256 });
    } catch (e) {
      setPacked({ error: e instanceof Error ? e.message : String(e) });
    }
  };

  useEffect(() => {
    let live = true;
    const read = () => void packages().then((l) => live && setList(l));
    read();
    const off = subscribePackages(read);
    // While this section is open, read the folders again every few seconds, so a fix shows without a click.
    const poll = setInterval(() => void refreshPackages(), 3000);
    return () => {
      live = false;
      off();
      clearInterval(poll);
    };
  }, []);

  const local = list.filter((p) => p.origin === "unpacked");

  const load = async (folder: string) => {
    if (!folder.trim()) return;
    setBusy(true);
    setProblems([]);
    try {
      const info = await loadUnpacked(folder.trim());
      setPath("");
      toast(`Loaded ${info.title ?? info.id} from its folder`);
    } catch (e) {
      setProblems(e instanceof MarketplaceError ? e.problems : [String(e)]);
    } finally {
      setBusy(false);
    }
  };
  const choose = async () => {
    const folder = await pickPackageFolder().catch(() => null);
    if (folder) {
      setPath(folder);
      await load(folder);
    }
  };
  const forget = async (p: PackageInfo) => {
    try {
      await removePackage(p);
      toast(`Stopped testing ${p.title ?? p.id}; the folder is untouched`);
    } catch (e) {
      toast(`Not removed: ${e instanceof Error ? e.message : String(e)}`);
    }
    // the list now: a copy with the same files in another place says nothing to `subscribePackages`
    setList(await packages());
  };

  return (
    <div className="mx-auto flex w-full max-w-200 flex-col gap-5 px-6 py-6 max-sm:px-4" data-testid="developer-panel">
      <section className="space-y-2" aria-label="Start from an example">
        <h2 className="text-lead font-medium text-ui-1">Start from an example</h2>
        <p className="text-body text-ui-3">Download one, unpack it, change its id to your publisher's, and load the folder below.</p>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-2">
          {EXAMPLES.map((e) => (
            <li key={e.id} className="flex flex-col gap-2 rounded-ui-lg border border-ui-subtle bg-ui-panel p-3">
              <span className="text-body font-medium text-ui-1">{e.title}</span>
              <span className="flex-1 text-caption text-ui-3">{e.blurb}</span>
              <Button small icon={<Download />} className="self-start" onClick={() => void downloadExample(e).catch(() => toast(`Couldn't make ${e.file}`))}>
                Download
              </Button>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lead font-medium text-ui-1">Test a local package</h2>
        <p className="text-body text-ui-3">
          Load a package folder (one with <code className="font-ui-mono">widget.json</code> or <code className="font-ui-mono">theme.json</code>) straight from disk. It runs
          the same checks Themely runs, and every saved edit shows on screen within a few seconds: nothing to reinstall. Only you see it; nothing is uploaded.
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {isTauri() && (
            <Button variant="primary" icon={<FolderOpen />} disabled={busy} onClick={() => void choose()}>
              Choose folder…
            </Button>
          )}
          <Field
            aria-label="Package folder path"
            placeholder={isTauri() ? "or paste a folder path" : "Folder path on this computer, e.g. C:\\dev\\my-widget"}
            value={path}
            onChange={(e) => setPath(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void load(path)}
            className="min-w-64 flex-1"
            mono
          />
          <Button disabled={busy || !path.trim()} onClick={() => void load(path)}>
            Load
          </Button>
        </div>
        {problems.length > 0 && (
          <div role="alert" className="rounded-ui-md border border-ui-danger/40 bg-ui-danger/8 px-3 py-2 text-caption text-ui-2">
            <p className="font-medium text-ui-danger">The folder didn't pass its check:</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <h3 className="text-body font-medium text-ui-1">Loaded folders</h3>
          <span className="text-caption text-ui-3">{local.length ? `${local.length} of 16` : "none yet"}</span>
          <span className="flex-1" />
          <Button small variant="ghost" icon={<RefreshCw />} onClick={() => void refreshPackages()}>
            Check again
          </Button>
        </div>
        {local.map((p) => {
          const t = localTrust(p);
          const m = widgetManifest(p);
          return (
            <article key={p.id} className="space-y-2 rounded-ui-lg border border-ui-subtle bg-ui-panel px-4 py-3" data-testid="local-package">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-body font-medium text-ui-1">{p.title ?? p.id}</span>
                {p.version && <span className="font-ui-mono text-caption text-ui-3">{p.version}</span>}
                <StatusChip tone={t.tone}>{t.label}</StatusChip>
                <span className="flex-1" />
                {m && !p.problems?.length && p.trust?.state !== "modified" && p.trust?.state !== "revoked" && (
                  <Button small icon={<Plus />} onClick={() => onAdd(p.id, m.title, m.size.default)}>
                    Add to screen
                  </Button>
                )}
                {!p.problems?.length && (
                  <Button small variant="ghost" icon={<Package />} onClick={() => (setPacked(null), setSubmitting(p))}>
                    Package for Themely…
                  </Button>
                )}
                <Button small variant="ghost" icon={<X />} onClick={() => void forget(p)}>
                  Stop testing
                </Button>
              </div>
              <p className="font-ui-mono text-caption text-ui-3">{p.id}</p>
              {t.note && <p className="text-caption text-ui-3">{t.note}</p>}
              {p.problems?.length ? (
                <ul className="list-disc space-y-0.5 pl-5 text-caption text-ui-danger">
                  {p.problems.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              ) : (
                <>
                  {p.kind === "theme" && <p className="text-caption text-ui-3">On the Theme page under Yours, as Local folder (testing): apply it there, and each saved edit shows within a few seconds.</p>}
                  {!!p.grants?.length && (
                    <ul className="space-y-0.5 text-caption text-ui-2">
                      {p.grants.map((g) => (
                        <li key={g} className={isWideGrant(g) ? "text-ui-warn" : undefined}>
                          {grantText(g)}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </article>
          );
        })}
        {!local.length && <p className="text-caption text-ui-3">A loaded folder stays listed until you stop testing it, across restarts.</p>}
      </section>

      <AlertDialogParts.Root open={!!submitting} onOpenChange={(o) => !o && setSubmitting(null)}>
        {submitting && (
          <AlertDialogParts.Content>
            <AlertDialogParts.Title>Package {submitting.title ?? submitting.id} for Themely</AlertDialogParts.Title>
            <AlertDialogParts.Description>
              <span className="font-ui-mono">{submitting.id}</span> {submitting.version}
            </AlertDialogParts.Description>
            <ul className="space-y-1.5 text-caption text-ui-2" data-testid="submit-checklist">
              <li className="text-ui-ok">It passes the checks Themely runs.</li>
              {submitting.trust?.state === "signed" || submitting.trust?.state === "verified" || submitting.trust?.state === "checked" ? (
                <li className="text-ui-ok">It carries a publisher signature{submitting.trust.signer ? ` (${submitting.trust.signer})` : ""}.</li>
              ) : (
                <li className="text-ui-warn">
                  It isn't signed yet: Themely takes only packages signed with a key you registered. Sign it, then package it again:
                  <code className="mt-1 block font-ui-mono text-micro text-ui-1">node tools/packages/sign.mjs &lt;folder&gt; --key &lt;you&gt;.key</code>
                </li>
              )}
              <li>It asks for: {submitting.grants?.length ? submitting.grants.map(grantText).join(" · ") : "nothing beyond drawing on the screen"}.</li>
              <li>Its id's publisher ({submitting.id.split(".")[1]}) must be the name you claimed on Themely.</li>
            </ul>
            {packed && "error" in packed && <p role="alert" className="text-caption text-ui-danger">{packed.error}</p>}
            {packed && "name" in packed && (
              <p className="text-caption text-ui-ok">
                Saved {packed.name}
                {packed.sha256 && <span className="block font-ui-mono text-micro text-ui-3">sha256 {packed.sha256}</span>}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button small variant="ghost" onClick={() => setSubmitting(null)}>
                Close
              </Button>
              <a
                href={THEMELY_AUTHOR_PACKAGES}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-7 items-center gap-1.5 rounded-ui-sm px-2.5 text-body font-medium text-ui-2 hover:bg-ui-raised hover:text-ui-1"
              >
                <ExternalLink className="h-4 w-4" /> Open Themely
              </a>
              <Button small variant="primary" icon={<Package />} onClick={() => void pack(submitting)}>
                Save ZIP
              </Button>
            </div>
          </AlertDialogParts.Content>
        )}
      </AlertDialogParts.Root>

      <section className="space-y-2">
        <h3 className="text-body font-medium text-ui-1">Before you publish</h3>
        <p className="text-caption text-ui-3">From the InfoPanel Studio repository, with your publisher key from Themely's Author settings › Packages:</p>
        <dl className="space-y-1.5">
          {COMMANDS.map(([what, cmd]) => (
            <div key={cmd} className="flex flex-wrap items-baseline gap-x-3">
              <dt className="w-56 shrink-0 text-caption text-ui-2">{what}</dt>
              <dd className="m-0 min-w-0 font-ui-mono text-caption text-ui-1">{cmd}</dd>
            </div>
          ))}
        </dl>
        <p className="text-caption text-ui-3">
          Then submit the zip in Themely's author dashboard, or with <code className="font-ui-mono">POST /api/v1/submissions</code> and a publish token. A local folder
          with the same id as an installed package takes its place while you test it.
        </p>
      </section>
    </div>
  );
}
