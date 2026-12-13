import { Kbd } from "@/components/ui/kbd";
import type { QaView } from "./url-state";

const HINTS: readonly (readonly [keys: readonly string[], what: string])[] = [
  [["/"], "search"],
  [["J", "K"], "widget"],
  [["←", "→"], "frame"],
  [["N"], "note"],
  [["P"], "pick"],
  [["V", "H", "Z", "M"], "tools"],
  [["C"], "check all"],
  [["Shift", "C"], "send"],
  [["1–4"], "canvas"],
  [["Esc"], "clear"],
];

type Hints = readonly (readonly [keys: readonly string[], what: string])[];

/** What each rail screen's keys are (its design footer): the keys `keyAction` gives it, and what Esc and Ctrl+Enter do there. */
const SCREEN_HINTS: Readonly<Record<Exclude<QaView, "widgets">, Hints>> = {
  compare: [
    [["←", "→"], "previous / next column"],
    [["D"], "show differences"],
    [["J", "K"], "widget"],
    [["Shift", "C"], "send"],
  ],
  runs: [
    [["/"], "filter runs"],
    [["J", "K"], "next / previous row"],
    [["Enter"], "open in Sizes"],
    [["C"], "check all"],
  ],
  notes: [
    [["/"], "search note text"],
    [["N"], "new note"],
    [["J", "K"], "next / previous note"],
  ],
  agent: [
    [["Shift", "C"], "send to agent"],
    [["Ctrl", "Enter"], "send"],
    [["Esc"], "close"],
  ],
  settings: [
    [["Ctrl", "Enter"], "save"],
    [["Esc"], "back"],
  ],
};

/** The foot: the page's keys as chips (a rail screen's are its own), and its address in mono. */
export function Footer({ href, view = "widgets" }: { href: string; view?: QaView }) {
  return (
    <footer className="flex h-8 items-center gap-4 px-3 text-micro text-ui-3">
      <span className="flex min-w-0 items-center gap-3 overflow-hidden whitespace-nowrap">
        {(view === "widgets" ? HINTS : SCREEN_HINTS[view]).map(([keys, what]) => (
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
