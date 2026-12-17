import { useRef, useState } from "react";
import { PopoverParts } from "@/components/ui/popover";
import { Film, Library, Trash2 } from "lucide-react";
import {
  AssetError,
  assetIdOf,
  deleteAsset,
  deleteUnused,
  formatBytes,
  listAssets,
  unusedAssets,
  type Asset,
  type AssetKind,
  type CleanUp,
} from "@/lib/assets";
import { cn } from "@/lib/utils";
import { ICON_BUTTON } from "./menu-styles";

interface LibraryState {
  assets: Asset[];
  /** Ids nothing refers to, as `unusedAssets` found when the popover opened. */
  unused: Set<string>;
}

interface MediaLibraryProps {
  kind: AssetKind;
  /** The field's current URL (highlighted, never offered as unused). */
  value: string | undefined;
  onPick: (url: string) => void;
}

const message = (err: unknown) => (err instanceof AssetError ? err.message : "Something went wrong.");

/**
 * The uploaded files of one kind in a popover: pick one, delete one, or
 * clean up every file nothing uses any more (after a confirm).
 */
export function MediaLibrary({ kind, value, onPick }: MediaLibraryProps) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<LibraryState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const [cleaned, setCleaned] = useState<CleanUp | null>(null);
  /** A delete is running: nothing can be picked, as it may be the file that goes. */
  const [busy, setBusy] = useState(false);
  const current = assetIdOf(value);

  // Only the latest read may publish files or errors, including a refresh after a deletion.
  const generation = useRef(0);
  const load = async () => {
    const request = ++generation.current;
    setError(null);
    try {
      const [assets, unused] = await Promise.all([
        listAssets(),
        // The files still show when it isn't known which are unused; none is offered to the clean up then.
        unusedAssets().catch((err: unknown) => {
          if (request === generation.current) setError(message(err));
          return [];
        }),
      ]);
      if (request !== generation.current) return;
      setState({ assets, unused: new Set(unused.map((a) => a.id).filter((id) => id !== current)) });
    } catch (err) {
      if (request !== generation.current) return;
      // What was listed before may be gone: no choices rather than old ones.
      setState(null);
      setError(message(err));
    }
  };

  // A closed popover can still have a read in flight. Never show its choices when reopening.
  const toggle = (next: boolean) => {
    setOpen(next);
    if (next) void load();
    else {
      generation.current++;
      setState(null);
      setError(null);
      setConfirmCleanup(false);
      setCleaned(null);
    }
  };

  /** Runs `deletes`, then reads the list again; a failure stays on show over the fresh list. */
  const change = async (deletes: () => Promise<void>) => {
    let failed: string | null = null;
    setBusy(true);
    setCleaned(null);
    try {
      await deletes();
    } catch (err) {
      failed = message(err);
    }
    setConfirmCleanup(false);
    const refresh = load();
    const request = generation.current;
    await refresh;
    if (failed && request === generation.current) setError(failed);
    setBusy(false);
  };

  const shown = state?.assets.filter((a) => a.kind === kind) ?? [];
  const unusedIds = state ? state.assets.filter((a) => state.unused.has(a.id)).map((a) => a.id) : [];

  return (
    <PopoverParts.Root open={open} onOpenChange={toggle}>
      <PopoverParts.Trigger className={ICON_BUTTON} title="Uploaded files">
        <Library className="h-3 w-3" />
      </PopoverParts.Trigger>
      <PopoverParts.Content sideOffset={4} align="end" className="w-72 space-y-2 text-caption">
        <div className="flex items-center justify-between">
          <PopoverParts.Title className="font-medium text-ui-1">Uploaded {kind === "image" ? "images" : "videos"}</PopoverParts.Title>
          <span className="text-micro text-ui-4">{state ? `${shown.length} files` : "Loading…"}</span>
        </div>
        {error && (
          <div role="alert" className="text-micro text-ui-danger">
            {error}
          </div>
        )}
        {cleaned && (
          <div role="status" className="text-micro text-ui-4">
            {`Deleted ${cleaned.deleted.length} file${cleaned.deleted.length === 1 ? "" : "s"}.`}
            {cleaned.used.length > 0 && ` Kept ${cleaned.used.length} that ${cleaned.used.length === 1 ? "is" : "are"} in use now.`}
            {cleaned.failed.length > 0 && ` ${cleaned.failed.length} could not be deleted; try again.`}
          </div>
        )}
        {state && shown.length === 0 && (
          <p className="py-4 text-center text-micro text-ui-4">
            Nothing uploaded yet. Use Upload… or drop a file on the field.
          </p>
        )}
        {shown.length > 0 && (
          <div className="grid max-h-64 grid-cols-3 gap-1.5 overflow-y-auto">
            {shown.map((a) => (
              <AssetTile
                key={a.id}
                asset={a}
                selected={a.id === current}
                disabled={busy}
                badge={state?.unused.has(a.id) ? "unused" : cleaned?.used.includes(a.id) ? "in use" : undefined}
                onPick={() => {
                  onPick(a.url);
                  toggle(false);
                }}
                onDelete={() => void change(() => deleteAsset(a.id))}
              />
            ))}
          </div>
        )}
        <CleanupRow
          count={unusedIds.length}
          confirming={confirmCleanup}
          disabled={busy}
          onAsk={() => setConfirmCleanup(true)}
          onCancel={() => setConfirmCleanup(false)}
          // The list was read when the popover opened: each file is checked again now, and one in use by then stays.
          onConfirm={() => void change(async () => setCleaned(await deleteUnused(unusedIds)))}
        />
      </PopoverParts.Content>
    </PopoverParts.Root>
  );
}

/** "Clean up unused" for every kind, behind an inline confirm. */
function CleanupRow({
  count,
  confirming,
  disabled,
  onAsk,
  onCancel,
  onConfirm,
}: {
  count: number;
  confirming: boolean;
  disabled: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (confirming) {
    return (
      <div className="space-y-1.5 border-t border-ui-default pt-2">
        <p className="text-micro text-ui-4">
          Delete {count} file{count === 1 ? "" : "s"} nothing uses (images and videos)? Undo can&apos;t bring them back.
        </p>
        <div className="flex justify-end gap-1.5">
          <button type="button" disabled={disabled} onClick={onCancel} className="rounded-md border border-ui-default px-2 py-1 hover:bg-ui-hover disabled:pointer-events-none disabled:opacity-40">
            Cancel
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={onConfirm}
            className="rounded-md bg-ui-danger px-2 py-1 text-white hover:opacity-90 disabled:pointer-events-none disabled:opacity-40"
          >
            Delete {count}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-center justify-between border-t border-ui-default pt-2">
      <span className="text-micro text-ui-4">{count} unused (images and videos)</span>
      <button
        type="button"
        disabled={disabled || count === 0}
        onClick={onAsk}
        className="rounded-md border border-ui-default px-2 py-1 hover:bg-ui-hover disabled:pointer-events-none disabled:opacity-40"
      >
        Clean up unused…
      </button>
    </div>
  );
}

function AssetTile({
  asset,
  selected,
  badge,
  disabled,
  onPick,
  onDelete,
}: {
  asset: Asset;
  selected: boolean;
  badge?: string;
  disabled: boolean;
  onPick: () => void;
  onDelete: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div
      className={cn(
        "group relative overflow-hidden rounded-md border bg-ui-app",
        selected ? "border-ui-accent" : "border-ui-default"
      )}
    >
      <button type="button" disabled={disabled} onClick={onPick} title={`Use this ${asset.kind}`} className="block aspect-video w-full disabled:opacity-40">
        {asset.kind === "image" ? (
          <img src={asset.url} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <span className="relative block h-full w-full">
            {/* The first frame as the thumbnail. */}
            <video src={`${asset.url}#t=0.1`} muted preload="metadata" className="h-full w-full object-cover" />
            <Film className="absolute bottom-1 left-1 h-3 w-3 text-white drop-shadow" />
          </span>
        )}
      </button>
      <div className="flex items-center justify-between gap-1 px-1 py-0.5 text-nano text-ui-4">
        <span className="tabular-nums">{formatBytes(asset.size)}</span>
        {badge && <span className="rounded-full bg-ui-hover px-1 text-nano leading-tight">{badge}</span>}
      </div>
      <button
        type="button"
        disabled={disabled}
        onClick={() => (confirming ? onDelete() : setConfirming(true))}
        onBlur={() => setConfirming(false)}
        title={confirming ? "Click again to delete" : "Delete from the server"}
        className={cn(
          "absolute right-0.5 top-0.5 flex h-5 items-center justify-center rounded bg-black/60 px-1 text-white opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100",
          confirming && "bg-ui-danger opacity-100"
        )}
      >
        <Trash2 className="h-3 w-3" />
        {confirming && <span className="ml-0.5 text-nano">Delete?</span>}
      </button>
    </div>
  );
}
