import { Kbd } from "@/components/ui/kbd";

const HINTS: readonly (readonly [keys: readonly string[], what: string])[] = [
  [["/"], "search"],
  [["J", "K"], "widget"],
  [["←", "→"], "frame"],
  [["N"], "note"],
  [["P"], "pick"],
  [["C"], "check all"],
  [["Shift", "C"], "send"],
  [["1–4"], "canvas"],
  [["Esc"], "clear"],
];

/** What a rail screen's keys are: Check all, Send to Claude, and Esc back to the widgets. */
const RAIL_HINTS: readonly (readonly [keys: readonly string[], what: string])[] = [
  [["C"], "check all"],
  [["Shift", "C"], "send"],
  [["Esc"], "widgets"],
];

/** The foot: the page's keys as chips (a rail screen's are fewer), and its address in mono. */
export function Footer({ href, rail }: { href: string; rail?: boolean }) {
  return (
    <footer className="flex h-8 items-center gap-4 px-3 text-micro text-ui-3">
      <span className="flex min-w-0 items-center gap-3 overflow-hidden whitespace-nowrap">
        {(rail ? RAIL_HINTS : HINTS).map(([keys, what]) => (
          <span key={what} className="flex items-center gap-1">
            {keys.map((k) => (
              <Kbd key={k}>{k}</Kbd>
            ))}
            {what}
          </span>
        ))}
      </span>
      <span className="flex-1" />
      <span className="min-w-0 truncate font-ui-mono">{href}</span>
    </footer>
  );
}
