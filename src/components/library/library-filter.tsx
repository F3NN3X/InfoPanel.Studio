/**
 * The toolbar's Filter popover: the tags of the list on show (the most frequent seven; they change with the node) and the
 * "Used by" screen, which narrows the list to what that screen has a copy of.
 */
import { ListFilter } from "lucide-react";
import { PopoverParts } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { TOOL } from "./library-tool";

export interface FilterPopoverProps {
  tags: string[];
  tag: string | null;
  onTag: (tag: string | null) => void;
  /** A screen id, "" = any screen. */
  usedBy: string;
  onUsedBy: (id: string) => void;
  screens: { id: string; name: string }[];
}

export function FilterPopover({ tags, tag, onTag, usedBy, onUsedBy, screens }: FilterPopoverProps) {
  const active = (tag ? 1 : 0) + (usedBy ? 1 : 0);
  return (
    <PopoverParts.Root>
      <PopoverParts.Trigger className={cn(TOOL, "data-popup-open:bg-ui-active", active > 0 && "border-ui-accent")}>
        <ListFilter className="h-3.5 w-3.5" aria-hidden />
        Filter{active > 0 && ` · ${active}`}
      </PopoverParts.Trigger>
      <PopoverParts.Content align="start" className="flex w-72 flex-col gap-3 p-3">
        <label className="flex flex-col gap-1.5 text-caption text-ui-3">
          Used by
          <select
            aria-label="Used by"
            value={usedBy}
            onChange={(e) => onUsedBy(e.target.value)}
            className="h-(--ui-h-field) rounded-ui-md border border-ui-default bg-ui-panel px-2.5 text-body text-ui-2"
          >
            <option value="">Used by any screen</option>
            {screens.map((s) => (
              <option key={s.id} value={s.id}>
                Used by {s.name}
              </option>
            ))}
          </select>
        </label>
        <div role="group" aria-label="Tags" className="flex flex-col gap-1.5">
          <span className="text-caption text-ui-3">Tags</span>
          {tags.length === 0 ? (
            <span className="text-caption text-ui-4">Nothing here has a tag yet.</span>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {tags.map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={tag === t}
                  onClick={() => onTag(tag === t ? null : t)}
                  className={cn(
                    "h-6.5 rounded-full border border-ui-default px-2.5 text-caption text-ui-2 hover:border-ui-strong",
                    tag === t && "border-ui-accent bg-ui-accent/15 text-ui-1",
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
          )}
        </div>
        {active > 0 && (
          <button
            type="button"
            onClick={() => {
              onTag(null);
              onUsedBy("");
            }}
            className="h-(--ui-h-control) self-start rounded-ui-md px-2 text-caption text-ui-3 hover:text-ui-1"
          >
            Clear filters
          </button>
        )}
      </PopoverParts.Content>
    </PopoverParts.Root>
  );
}
