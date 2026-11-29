/**
 * The Library's Grid and Shelves views (spec §3, §10.4). Single-click selects a card, double-click opens it, and every
 * card drags onto the canvas (§8). The toolbar above them is `library-toolbar.tsx`.
 */
import type { ReactNode } from "react";
import { Ban, ChevronRight, Copy, HardDrive } from "lucide-react";
import type { LibraryItem } from "@/lib/library";
import type { CollectionId, LibraryIndex } from "@/lib/my-library/model";
import { onRovingKeyDown } from "@/lib/roving";
import { LibraryCard, stopId, UploadTile } from "./library-cards";
import type { ClickMod } from "./multi-delete";

/* ---- grid ---- */

export interface GridViewProps {
  title: string;
  items: LibraryItem[];
  index: LibraryIndex;
  selectedId: string | null;
  /** The cards ticked for a multi-delete. */
  picked: readonly string[];
  selectMode: boolean;
  onSelect: (item: LibraryItem, mod: ClickMod) => void;
  onOpen: (item: LibraryItem) => void;
  /** Right-click on a card at a viewport point. */
  onMenu?: (item: LibraryItem, x: number, y: number) => void;
  /** Delete on a focused card. */
  onRemove?: (item: LibraryItem) => void;
  onFiles: (files: File[]) => void;
  /** A search found nothing. */
  searching: boolean;
  /** The library is empty: the upload tile fills the grid. */
  empty: boolean;
  /** The collection holds uploads (everything of yours, images, videos): it starts with the upload tile. */
  uploadTile: boolean;
}

export function GridView(p: GridViewProps) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
      {p.searching && p.items.length === 0 ? (
        <p className="py-16 text-center text-body text-ui-4">Nothing matches. Every word must match a name, tag, type or size.</p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
          {/* The upload tile is a button, which a listbox may not hold: the cards' listbox is laid out as part of the grid. */}
          {!p.searching && p.uploadTile && <UploadTile onFiles={p.onFiles} wide={p.empty} />}
          <div role="listbox" aria-label={p.title} onKeyDown={(e) => onRovingKeyDown(e, '[role="option"]', false)} className="contents">
            {p.items.map((item) => (
              <LibraryCard
                key={item.id}
                item={item}
                index={p.index}
                selected={p.selectedId === item.id}
                checked={p.picked.includes(item.id)}
                tabStop={item.id === stopId(p.items, p.selectedId)}
                selectMode={p.selectMode}
                onSelect={(mod) => p.onSelect(item, mod)}
                onOpen={() => p.onOpen(item)}
                onMenu={p.onMenu && ((x, y) => p.onMenu?.(item, x, y))}
                onRemove={p.onRemove && (() => p.onRemove?.(item))}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const BannerButton = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="h-(--ui-h-control) rounded-ui-md border border-ui-default px-2.5 text-caption text-ui-1 hover:bg-ui-hover">
    {children}
  </button>
);

/* ---- shelves ---- */

export interface ShelvesViewProps {
  index: LibraryIndex;
  shelves: { id: CollectionId; title: string; note: string; items: LibraryItem[] }[];
  /** "Needs attention": one card per finding with its action. */
  attention: { id: string; title: string; text: string; action: string; onAction: () => void }[];
  selectedId: string | null;
  onSelect: (item: LibraryItem) => void;
  onOpen: (item: LibraryItem) => void;
  /** Right-click on a card at a viewport point. */
  onMenu?: (item: LibraryItem, x: number, y: number) => void;
  /** Delete on a focused card. */
  onRemove?: (item: LibraryItem) => void;
  onSeeAll: (id: CollectionId) => void;
}

export function ShelvesView(p: ShelvesViewProps) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
      {p.attention.length > 0 && (
        <div className="mb-6 grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3">
          {p.attention.map((a) => (
            <div key={a.id} className="flex items-center gap-3 rounded-ui-lg border border-ui-subtle bg-ui-panel p-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-ui-menu bg-ui-warn/15 text-ui-warn">
                {a.id === "duplicates" ? <Copy className="h-4 w-4" /> : a.id === "unused" ? <Ban className="h-4 w-4" /> : <HardDrive className="h-4 w-4" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-body font-medium text-ui-1">{a.title}</div>
                <div className="text-caption leading-snug text-ui-4">{a.text}</div>
              </div>
              <BannerButton onClick={a.onAction}>{a.action}</BannerButton>
            </div>
          ))}
        </div>
      )}
      {p.shelves
        .filter((s) => s.items.length > 0)
        .map((s) => (
          <section key={s.id} aria-label={s.title} className="mb-6">
            <div className="mb-2.5 flex items-baseline gap-2">
              <h3 className="text-lead font-medium text-ui-1">{s.title}</h3>
              <span className="text-caption text-ui-4">{s.note}</span>
              <span className="flex-1" />
              <button type="button" onClick={() => p.onSeeAll(s.id)} className="flex items-center gap-0.5 text-caption text-ui-3 hover:text-ui-1">
                See all <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div role="listbox" aria-label={s.title} onKeyDown={(e) => onRovingKeyDown(e, '[role="option"]', false)} className="flex gap-3 overflow-x-auto pb-2">
              {s.items.map((item) => (
                <LibraryCard
                  key={item.id}
                  item={item}
                  index={p.index}
                  selected={p.selectedId === item.id}
                  tabStop={item.id === stopId(s.items, p.selectedId)}
                  onSelect={() => p.onSelect(item)}
                  onOpen={() => p.onOpen(item)}
                onMenu={p.onMenu && ((x, y) => p.onMenu?.(item, x, y))}
                onRemove={p.onRemove && (() => p.onRemove?.(item))}
                  reason={s.id === "suggested" ? p.index.suggested.find((x) => x.item.id === item.id)?.reason : undefined}
                  className="w-49 shrink-0"
                />
              ))}
            </div>
          </section>
        ))}
    </div>
  );
}
