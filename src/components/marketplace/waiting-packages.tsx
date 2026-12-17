// The packages a change was cut short for (a crash in the middle of an update or an uninstall): the store kept every copy and uses none of
// them until the user says which (sidegrid-server's set_aside.rs). One row per package in the Installed section, with Put back for each copy
// that could run, after the same sheet an install shows, and Remove for all of them, which asks first. A stored widget (widgets.rs) whose
// copies wait has a row too, with Remove only: the Widgets page doesn't list it, and an import of another signer is refused over it.
import { useEffect, useState } from "react";
import { Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AlertDialogParts } from "@/components/ui/dialog";
import { StatusChip } from "@/components/ui/status-chip";
import type { PackageInfo } from "@/widgets/scripted/packages";
import { GrantList } from "./grant-list";
import { putBack, removePackage, removeWaitingWidget, waitingPackages, waitingWidgets, type WaitingCopy, type WaitingPackage, type WaitingWidget } from "./marketplace-api";
import { canPutBack, originOf } from "./marketplace-model";
import { RemoveSheet } from "./remove-sheet";

interface WaitingPackagesProps {
  /** The packages the store lists now: a waiting one is among them when a damaged copy is in its place. Read again with each new list. */
  list: readonly PackageInfo[];
  /** The packages with a row here (`pendingPackages`): their own rows leave Remove to it. */
  pending: readonly string[];
  toast: (message: string) => void;
}

/** A Remove waiting for its answer. */
interface Removal {
  name: string;
  /** What is deleted, as the question says it. */
  what: string;
  run: () => Promise<void>;
}

const badgeOf = (id: string, c: WaitingCopy) => originOf({ id, origin: "import", problems: c.problems, trust: c.trust ?? undefined, unreadable: c.unreadable });
const nameOf = (c: WaitingCopy) => (c.version ? `Version ${c.version}` : c.unreadable ? "A copy" : "A damaged copy");
/** Why a copy can't be put back; one that can't be read right now has no verdict. */
const whyNot = (c: WaitingCopy) => (canPutBack(c) || c.unreadable ? undefined : (c.problems[0] ?? c.trust?.reason));
const dateOf = (c: WaitingCopy) => (c.installedAt ? `installed ${new Date(c.installedAt).toLocaleDateString(undefined, { dateStyle: "medium" })}` : undefined);

export function WaitingPackages({ list, pending, toast }: WaitingPackagesProps) {
  const [waiting, setWaiting] = useState<WaitingPackage[]>([]);
  const [widgets, setWidgets] = useState<WaitingWidget[]>([]);
  const [asking, setAsking] = useState<{ id: string; copy: WaitingCopy } | null>(null);
  const [removing, setRemoving] = useState<Removal | null>(null);
  // a refusal can mean that the copies changed, which the list of packages doesn't say: they are read again after every try
  const [tried, setTried] = useState(0);

  useEffect(() => {
    let live = true;
    void waitingPackages(pending).then((now) => live && setWaiting(now));
    // a read that failed says nothing: the rows stay
    void waitingWidgets().then((now) => live && now && setWidgets(now));
    return () => {
      live = false;
    };
  }, [list, pending, tried]);

  const back = async () => {
    if (!asking) return;
    const { id, copy } = asking;
    setAsking(null);
    try {
      await putBack(id, copy);
      toast(`Put back ${copy.name ?? id} ${copy.version ?? ""}`.trimEnd());
    } catch (e) {
      toast(`Not put back: ${e instanceof Error ? e.message : String(e)}`);
    }
    setTried((n) => n + 1);
  };
  const askRemove = (w: WaitingPackage, name: string, copies: WaitingCopy[]) => {
    const inPlace = list.find((p) => p.id === w.id);
    const what = `This deletes ${copies.length === 1 ? "the kept copy" : copies.length === 2 ? "both kept copies" : `all ${copies.length} kept copies`}${inPlace ? " and the one in its place" : ""} for good.`;
    setRemoving({
      name,
      what: copies.some((c) => c.unreadable) ? `${what} A copy that can't be read right now may be whole: you can wait and look again first.` : what,
      run: () => removePackage(inPlace ?? { id: w.id, origin: "pending" }),
    });
  };
  const askRemoveWidget = ({ id, inPlace }: WaitingWidget) =>
    setRemoving({
      name: id,
      what: `This deletes all kept copies for good${inPlace ? `, and the widget in its place too, which is whole but refused: ${inPlace.trust.replace(/^refused:/, "")}` : ""}. A widget you made here can't be brought back; one that came from a file can be imported again.`,
      run: async () => {
        await removeWaitingWidget(id);
        setWidgets((now) => now.filter((w) => w.id !== id));
      },
    });
  const remove = async () => {
    if (!removing) return;
    const { name, run } = removing;
    setRemoving(null);
    try {
      await run();
      toast(`Removed ${name}`);
    } catch (e) {
      toast(`Not removed: ${e instanceof Error ? e.message : String(e)}`);
    }
    setTried((n) => n + 1);
  };

  if (!waiting.length && !widgets.length) return null;
  const badge = asking && badgeOf(asking.id, asking.copy);
  return (
    <section aria-label="Waiting for you" className="space-y-2">
      <ul className="space-y-2">
        {waiting.map((w) => {
          const name = w.copies?.find((c) => c.name)?.name ?? w.id;
          const testing = list.some((p) => p.id === w.id && p.origin === "unpacked");
          return (
            <li key={w.id} className="space-y-1.5 rounded-ui-lg border border-ui-warn/40 bg-ui-warn/10 px-4 py-3" data-testid="waiting-package">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-body font-medium text-ui-1">{name}</span>
                <StatusChip tone="warn">Not in use</StatusChip>
                <span className="flex-1" />
                {!testing && w.copies && (
                  <Button small variant="ghost" icon={<Trash2 />} onClick={() => askRemove(w, name, w.copies ?? [])}>
                    Remove…
                  </Button>
                )}
              </div>
              <p className="font-ui-mono text-caption text-ui-3">{w.id}</p>
              <p className="text-caption text-ui-2">
                A change to this package was cut short. Its copies were kept, and none is used until you put one back.
                {!w.copies && " They can't be read right now."}
                {testing && " Stop testing the folder with this id first."}
              </p>
              <ul className="space-y-1">
                {w.copies?.map((c, i) => {
                  const b = badgeOf(w.id, c);
                  return (
                    <li key={c.copySha256 ?? i} className="flex flex-wrap items-center gap-2 text-caption text-ui-2">
                      <span>{[nameOf(c), dateOf(c)].filter(Boolean).join(", ")}</span>
                      <StatusChip tone={b.tone}>{b.label}</StatusChip>
                      {whyNot(c) && <span className="text-ui-danger">{whyNot(c)}</span>}
                      <span className="flex-1" />
                      {canPutBack(c) && !testing && (
                        <Button small icon={<Undo2 />} onClick={() => setAsking({ id: w.id, copy: c })}>
                          Put back…
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
        {widgets.map(({ id, inPlace }) => (
          <li key={id} className="space-y-1.5 rounded-ui-lg border border-ui-warn/40 bg-ui-warn/10 px-4 py-3" data-testid="waiting-package">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-ui-mono text-body font-medium text-ui-1">{id}</span>
              <StatusChip tone="warn">Not in use</StatusChip>
              <span className="flex-1" />
              <Button small variant="ghost" icon={<Trash2 />} onClick={() => askRemoveWidget({ id, inPlace })}>
                Remove…
              </Button>
            </div>
            <p className="text-caption text-ui-2">
              A change to this stored widget was cut short. Its copies were kept, and none is in use. They are deleted when a widget with this id is imported or saved on the Widgets
              page, or when you remove them here.
            </p>
          </li>
        ))}
      </ul>

      <RemoveSheet name={removing?.name} what={removing?.what ?? ""} onCancel={() => setRemoving(null)} onRemove={() => void remove()} />

      <AlertDialogParts.Root open={!!asking} onOpenChange={(open) => !open && setAsking(null)}>
        {asking && badge && (
          <AlertDialogParts.Content>
            <AlertDialogParts.Title>
              Put back {asking.copy.name ?? asking.id} {asking.copy.version}?
            </AlertDialogParts.Title>
            <AlertDialogParts.Description>
              A copy kept on this computer: <span className="font-ui-mono">{asking.id}</span>
            </AlertDialogParts.Description>
            <p className="flex items-center gap-2 text-caption text-ui-2">
              <StatusChip tone={badge.tone}>{badge.label}</StatusChip>
              {asking.copy.trust?.state === "unverified" && "Nobody signed it: put it back only if you trust where it came from."}
            </p>
            <p className="text-caption font-medium text-ui-3">{asking.copy.grants?.length ? "It can:" : "It asks for nothing beyond drawing on the screen."}</p>
            <GrantList grants={asking.copy.grants ?? []} />
            <div className="flex justify-end gap-2">
              <Button small variant="ghost" onClick={() => setAsking(null)}>
                Cancel
              </Button>
              <Button small variant="primary" onClick={() => void back()}>
                Put back
              </Button>
            </div>
          </AlertDialogParts.Content>
        )}
      </AlertDialogParts.Root>
    </section>
  );
}
