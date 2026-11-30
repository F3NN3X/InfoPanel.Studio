import { SlidersHorizontal } from "lucide-react";
import { CONTROL_MOTION, FOCUS_RING } from "@/components/ui/button";
import { Popover } from "@/components/ui/popover";
import { Tag } from "@/components/ui/tag";
import { Toggle } from "@/components/ui/toggle";
import type { Health } from "@/lib/data-points";
import { cn } from "@/lib/utils";
import { GROUP_LABEL, HEALTH_LABEL, StatusDot } from "./explorer-parts";
import type { TypeFilter } from "./explorer-model";

const HEALTHS: Health[] = ["ok", "warn", "off"];

const TYPES: { value: TypeFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "number", label: "Numbers" },
  { value: "text", label: "Text" },
  { value: "image", label: "Images" },
  { value: "list", label: "Lists" },
  { value: "url", label: "Links" },
];

interface FiltersPopoverProps {
  /** The health chip that narrows the source list, if one is on. */
  health: Health | null;
  onHealth: (health: Health | null) => void;
  /** Sources per health, for the chips. */
  counts: Record<Health, number>;
  type: TypeFilter;
  onType: (type: TypeFilter) => void;
  /** Points with no value in the scope: the count beside Hide empty. */
  emptyCount: number;
  hideEmpty: boolean;
  onHideEmpty: (on: boolean) => void;
  inUse: boolean;
  onInUse: (on: boolean) => void;
}

/** The Data page's Filters button: health chips, Type tags and the two switches in one popover, with a badge counting the ones that are on. */
export function FiltersPopover({ health, onHealth, counts, type, onType, emptyCount, hideEmpty, onHideEmpty, inUse, onInUse }: FiltersPopoverProps) {
  const active = (health !== null ? 1 : 0) + (type !== "all" ? 1 : 0) + (hideEmpty ? 1 : 0) + (inUse ? 1 : 0);
  return (
    <Popover
      align="end"
      className="w-72 p-3"
      triggerClassName={cn(
        "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-ui-md px-3 text-body font-medium text-ui-2 hover:bg-ui-raised hover:text-ui-1 aria-expanded:bg-ui-raised aria-expanded:text-ui-1 [&_svg]:h-4 [&_svg]:w-4",
        FOCUS_RING,
        CONTROL_MOTION
      )}
      trigger={
        <>
          <SlidersHorizontal strokeWidth={1.5} />
          <span className="max-xl:sr-only">Filters</span>
          {active > 0 && (
            <span aria-label={`${active} on`} className="grid h-4 min-w-4 place-items-center rounded-full bg-ui-raised px-1 text-micro text-ui-1">
              {active}
            </span>
          )}
        </>
      }
    >
      <section aria-label="Filters" className="flex flex-col gap-3 font-ui">
        <h2 className={`${GROUP_LABEL} m-0`}>Source health</h2>
        <div role="group" aria-label="Source health" className="flex flex-wrap gap-1.5">
          {HEALTHS.map((h) => (
            <Tag key={h} selected={health === h} onClick={() => onHealth(health === h ? null : h)}>
              <StatusDot health={h} />
              {counts[h]} {HEALTH_LABEL[h]}
            </Tag>
          ))}
        </div>
        <h2 className={`${GROUP_LABEL} m-0`}>Type</h2>
        <div role="group" aria-label="Type" className="flex flex-wrap gap-1.5">
          {TYPES.map((t) => (
            <Tag key={t.value} selected={type === t.value} onClick={() => onType(t.value)}>
              {t.label}
            </Tag>
          ))}
        </div>
        <div className="flex flex-col gap-1 pt-1">
          <label className="flex h-8 items-center gap-2 text-body text-ui-2">
            <span className="flex-1">
              Hide empty <span className="ml-1 font-ui-mono text-caption text-ui-hint">{emptyCount}</span>
            </span>
            <Toggle label="Hide empty" checked={hideEmpty} onChange={onHideEmpty} />
          </label>
          <label className="flex h-8 items-center gap-2 text-body text-ui-2">
            <span className="flex-1">Only in use</span>
            <Toggle label="Only in use" checked={inUse} onChange={onInUse} />
          </label>
        </div>
      </section>
    </Popover>
  );
}
