import { cn } from "@/lib/utils";
import type { ListStatus } from "./filters";

/** A status's mark: an issue a square, a flag or a looks finding a diamond, a note round in the accent, clean round green, the rest rings (not checked: grey; read before it settled: amber). Shapes, not only colours. */
const SHAPE: Readonly<Record<ListStatus, string>> = {
  error: "rounded-[2px] bg-ui-danger",
  warn: "rotate-45 rounded-[1px] bg-ui-warn",
  note: "rounded-full bg-ui-accent",
  unsettled: "rounded-full border-[1.5px] border-ui-warn",
  ok: "rounded-full bg-ui-ok",
  unchecked: "rounded-full border-[1.5px] border-ui-control",
};

export function StatusShape({ status, label, className }: { status: ListStatus; label?: string; className?: string }) {
  return <span role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} className={cn("inline-block h-2 w-2 shrink-0", SHAPE[status], className)} />;
}
